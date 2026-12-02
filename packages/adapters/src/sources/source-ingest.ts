import type { ArtifactStore, JobPublisher } from "@rakazo/adapter-kit";
import { createAdapterContext } from "@rakazo/adapter-kit";
import { BotSourceKindSchema } from "@rakazo/contracts";
import type { PrismaClient, ThreadEvents } from "@rakazo/db";
import { failBotSource, runAsSystem, saveParsedBotSource } from "@rakazo/db";
import { parseSource } from "./parse-source.js";
import { SourceParseError } from "./source-chunking.js";
import { sourcesEmbedJob } from "./source-embeddings.js";
import { sourcesReviewJob } from "./source-review.js";

/** Longest a parse may take before its backup job runs it again in another process. */
const SOURCE_PARSE_TIMEOUT_MS = 10 * 60_000;
const SOURCE_PARSE_MARGIN_MS = 60_000;

export function sourceParseJobKey(sourceId: string): string {
  return `source-parse:${sourceId}`;
}

/**
 * The backup job for a source. Recorded with the source it is due after the parse's own timeout;
 * after a failed parse it is made due now.
 */
export function sourceParseJob(
  sourceId: string,
  delayMs = SOURCE_PARSE_TIMEOUT_MS + SOURCE_PARSE_MARGIN_MS,
) {
  return {
    name: "source.parse" as const,
    payload: { sourceId },
    replaceKey: sourceParseJobKey(sourceId),
    availableAt: new Date(Date.now() + delayMs),
  };
}

/**
 * Reads a stored source's file into located chunks and marks it ready, or failed with a reason
 * its owner can read. A source already settled or deleted is left alone. A file that cannot be
 * parsed fails for good; any other error propagates so the backup job tries again.
 */
export async function parseStoredSource(
  deps: {
    prisma: PrismaClient;
    artifacts: ArtifactStore;
    jobs: Pick<JobPublisher, "cancel" | "enqueue" | "enqueueIn">;
    events?: Pick<ThreadEvents, "publishSpaceChange">;
  },
  sourceId: string,
  options: { lastAttempt?: boolean } = {},
): Promise<void> {
  const source = await runAsSystem("read a bot source to parse it", () =>
    deps.prisma.botSource.findUnique({
      where: { id: sourceId },
      select: {
        status: true,
        kind: true,
        botId: true,
        spaceId: true,
        artifact: { select: { storageKey: true, userId: true } },
      },
    }),
  );
  if (source?.status === "parsing") {
    try {
      const context = createAdapterContext(
        { spaceId: source.spaceId, userId: source.artifact.userId },
        source.botId,
        `source-parse:${sourceId}`,
      );
      const bytes = await deps.artifacts.get(source.artifact.storageKey, context);
      const parsed = await parseSource(BotSourceKindSchema.parse(source.kind), bytes);
      // Queued before the source settles, so a failure here is retried with the parse itself.
      await deps.jobs.enqueue(sourcesReviewJob(source.botId));
      // Embedding is its own job, so a large file never holds up the parse or the review.
      await saveParsedBotSource(deps.prisma, sourceId, parsed, (tx, ready) =>
        deps.jobs.enqueueIn(tx, sourcesEmbedJob(ready)),
      );
      await deps.events?.publishSpaceChange?.(source.spaceId, "sources");
    } catch (error) {
      if (error instanceof SourceParseError) {
        await failBotSource(deps.prisma, sourceId, error.message);
        await deps.events?.publishSpaceChange?.(source.spaceId, "sources");
      } else {
        if (options.lastAttempt) {
          await failBotSource(deps.prisma, sourceId, "This file could not be read. Try again.");
          await deps.events?.publishSpaceChange?.(source.spaceId, "sources");
        }
        throw error;
      }
    }
  }
  await deps.jobs.cancel(sourceParseJobKey(sourceId));
}
