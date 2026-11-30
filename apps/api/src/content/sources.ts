import type { ArtifactStore, JobPublisher } from "@rakazo/adapter-kit";
import {
  parseStoredSource,
  sanitizeSourceName,
  sourceKind,
  sourceMimeType,
  sourceParseJob,
  sourceParseJobKey,
  sourcesReviewJob,
} from "@rakazo/adapters";
import type { Actor, BotSource } from "@rakazo/contracts";
import { BotSourceKindSchema, BotSourceStatusSchema } from "@rakazo/contracts";
import { ClientError, decodeAttachmentBase64 } from "@rakazo/core";
import type { BotSourceRow, PrismaClient, ThreadEvents } from "@rakazo/db";
import { IsolationError, listBotSources, removeBotSource, runAsSystem } from "@rakazo/db";
import { bestEffort } from "@rakazo/logging";
import { deleteArtifactFamily, storeOwnedArtifact } from "./artifacts.js";

interface SourceDeps {
  prisma: PrismaClient;
  artifacts: ArtifactStore;
  jobs: JobPublisher;
  events?: Pick<ThreadEvents, "publishSpaceChange">;
}

function botSourceView(row: BotSourceRow): BotSource {
  return {
    id: row.id,
    botId: row.botId,
    name: row.name,
    kind: BotSourceKindSchema.parse(row.kind),
    status: BotSourceStatusSchema.parse(row.status),
    error: row.error,
    size: row.artifact.size,
    pageCount: row.pageCount,
    needsOcrPages: row.needsOcrPages,
    createdAt: row.createdAt.toISOString(),
  };
}

export async function listSources(deps: SourceDeps, actor: Actor, botId: string) {
  const rows = await listBotSources(deps.prisma, { spaceId: actor.spaceId, botId });
  return rows.map(botSourceView);
}

/**
 * Stores the file and records the source with its backup job, then reads it into text in this
 * process without waiting for the queue. The caller already checked access to `input.botId`.
 */
export async function uploadSource(
  deps: SourceDeps & { maxSourceUploadSizeBytes: number },
  actor: Actor,
  input: { botId: string; name: string; mimeType: string; contentBase64: string },
): Promise<BotSource> {
  const name = sanitizeSourceName(input.name);
  const kind = sourceKind(name, input.mimeType);
  if (!kind) {
    throw new ClientError(
      "BAD_REQUEST",
      "Unsupported file type. Use PDF, PPTX, DOCX, HTML, text, Markdown, CSV or an image.",
    );
  }
  const bytes = decodeAttachmentBase64(input.contentBase64, deps.maxSourceUploadSizeBytes);
  const artifact = await storeOwnedArtifact(deps, actor, {
    botId: input.botId,
    name,
    mimeType: sourceMimeType(name, kind),
    bytes,
    standalone: true,
  });
  let row: BotSourceRow;
  try {
    row = await runAsSystem("record a bot source and its parse job", () =>
      deps.prisma.$transaction(async (tx) => {
        const created = await tx.botSource.create({
          data: { spaceId: actor.spaceId, botId: input.botId, artifactId: artifact.id, name, kind },
          include: { artifact: { select: { size: true } } },
        });
        await deps.jobs.enqueueIn(tx, sourceParseJob(created.id));
        return created;
      }),
    );
  } catch (error) {
    await bestEffort(
      "remove the file of a source that was not recorded",
      deleteArtifactFamily(deps, actor, { familyId: artifact.id }),
    );
    throw error;
  }
  void bestEffort(
    "parse a bot source",
    parseStoredSource(deps, row.id).catch(async (error: unknown) => {
      // Run the backup job now instead of after its timeout.
      await deps.jobs.enqueue(sourceParseJob(row.id, 0));
      throw error;
    }),
  );
  return botSourceView(row);
}

export async function removeSource(
  deps: SourceDeps,
  actor: Actor,
  input: { botId: string; sourceId: string },
) {
  const removed = await removeBotSource(
    deps.prisma,
    { spaceId: actor.spaceId, botId: input.botId },
    {
      sourceId: input.sourceId,
      reviewJob: (tx) => deps.jobs.enqueueIn(tx, sourcesReviewJob(input.botId)),
    },
  );
  if (!removed) throw new IsolationError();
  // A file the bot reviewed is deleted by the review that drops its notes.
  if (!removed.reviewed) {
    // The file's row owns the source and its text: deleting it removes them too.
    await deleteArtifactFamily(deps, actor, { familyId: removed.artifactId });
    await bestEffort(
      "cancel the parse job of a removed source",
      deps.jobs.cancel(sourceParseJobKey(input.sourceId)),
    );
  }
  return { ok: true as const };
}
