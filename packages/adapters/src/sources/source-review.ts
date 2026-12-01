import type { ArtifactStore, JobPublisher } from "@rakazo/adapter-kit";
import { createAdapterContext } from "@rakazo/adapter-kit";
import type { PrismaClient, ThreadEvents } from "@rakazo/db";
import { botSourceOutlines, claimBotSourceReview, runAsSystem, spaceTakesWork } from "@rakazo/db";
import { wakeRun } from "../runs/wakeups/wake-run.js";
import { outlineCharsPerSource, sourceReviewPrompt } from "./source-review.prompt.js";

/**
 * How long after the last upload or removal the review waits. A folder of files lands within
 * this window, so it is reviewed once, not file by file.
 */
const SOURCE_REVIEW_QUIET_MS = 20_000;
/** Reading the outlines of a whole folder runs inside the claim's transaction. */
const REVIEW_TRANSACTION_TIMEOUT_MS = 30_000;

export function sourcesReviewJob(botId: string, delayMs = SOURCE_REVIEW_QUIET_MS) {
  return {
    name: "sources.review" as const,
    payload: { botId },
    // Each new file or removal replaces the pending job and pushes it later.
    replaceKey: `sources-review:${botId}`,
    availableAt: new Date(Date.now() + delayMs),
  };
}

interface SourceReviewDeps {
  prisma: PrismaClient;
  artifacts: ArtifactStore;
  jobs: Pick<JobPublisher, "enqueue">;
  events?: Pick<ThreadEvents, "publishSpaceChange">;
}

/**
 * Has the bot skim the outlines of the files it has not reviewed, and drop the notes of removed
 * ones, in one run of its main chat. It reads no whole file: that is for teaching time. Reviewed files are marked in the transaction that creates the run, so a job
 * that runs twice, or two processes at once, start one run. A removed file's stored file is
 * deleted after the run is on the queue, never before.
 */
export async function reviewBotSources(deps: SourceReviewDeps, botId: string): Promise<void> {
  const bot = await runAsSystem("read a bot to review its course files", () =>
    deps.prisma.bot.findUnique({
      where: { id: botId },
      select: {
        spaceId: true,
        userId: true,
        archivedAt: true,
        thread: { select: { id: true } },
      },
    }),
  );
  if (!bot) return;
  const parsing = await runAsSystem("check whether course files are still being read", () =>
    deps.prisma.botSource.count({ where: { botId, status: "parsing", removedAt: null } }),
  );
  if (parsing > 0) {
    // Not a poll: the same keyed job is due again, so a folder is never split across reviews.
    await deps.jobs.enqueue(sourcesReviewJob(botId));
    return;
  }
  if (!bot.archivedAt && bot.thread) {
    const threadId = bot.thread.id;
    const started = await runAsSystem("start the review of a bot's course files", () =>
      deps.prisma.$transaction(
        async (tx) => {
          if (!(await spaceTakesWork(tx, bot.spaceId))) return null;
          const review = await claimBotSourceReview(tx, { spaceId: bot.spaceId, botId });
          if (!review) return null;
          const outlines = await botSourceOutlines(
            tx,
            { spaceId: bot.spaceId, botId },
            review.added.map((file) => file.id),
            outlineCharsPerSource(review.added.length),
          );
          const task = await tx.task.create({
            data: {
              spaceId: bot.spaceId,
              botId,
              threadId,
              userId: bot.userId,
              prompt: sourceReviewPrompt({ ...review, added: outlines }),
              status: "queued",
            },
          });
          const run = await tx.run.create({
            data: {
              spaceId: bot.spaceId,
              botId,
              threadId,
              userId: bot.userId,
              taskId: task.id,
              status: "queued",
              trigger: "sources",
            },
          });
          return run.id;
        },
        { timeout: REVIEW_TRANSACTION_TIMEOUT_MS },
      ),
    );
    if (started) {
      await wakeRun(deps.jobs, started);
      await deps.events?.publishSpaceChange?.(bot.spaceId, "runs");
    }
  }
  await deleteRemovedSources(deps, { spaceId: bot.spaceId, botId });
}

/**
 * Deletes the stored file, and with it the row, of every removed source whose notes are no
 * longer waiting on a review. A file removed after the review started keeps its row for the next.
 */
async function deleteRemovedSources(
  deps: SourceReviewDeps,
  bot: { spaceId: string; botId: string },
) {
  const files = await runAsSystem("find removed course files to delete", () =>
    deps.prisma.artifact.findMany({
      where: {
        botSource: {
          botId: bot.botId,
          removedAt: { not: null },
          OR: [{ analyzedAt: null }, { status: { not: "ready" } }],
        },
      },
      select: { id: true, storageKey: true, userId: true },
    }),
  );
  for (const file of files) {
    await deps.artifacts.remove(
      file.storageKey,
      createAdapterContext(
        { spaceId: bot.spaceId, userId: file.userId },
        bot.botId,
        `source-delete:${file.id}`,
      ),
    );
    // The file's row owns the source and its text: deleting it removes them too.
    await runAsSystem("delete a removed course file", () =>
      deps.prisma.artifact.deleteMany({ where: { id: file.id } }),
    );
  }
  if (files.length > 0) await deps.events?.publishSpaceChange?.(bot.spaceId, "sources");
}
