import type { PrismaClient } from "../database/client.js";
import { Prisma } from "../database/client.js";
import { runAsSystem } from "../database/row-security.js";

const SNIPPET_CHARS = 400;
const MAX_QUERY_TERMS = 12;
/** Chunks written per statement, which keeps each insert well under the parameter limit. */
const INSERT_BATCH = 500;
const READ_LOOKAHEAD = 200;

export interface BotSourceScope {
  spaceId: string;
  botId: string;
}

export interface BotSourceHit {
  sourceId: string;
  sourceName: string;
  /** Counts from 1 across the source; pass it to a read to continue from there. */
  chunk: number;
  locator: string;
  snippet: string;
}

export interface BotSourceChunkText {
  chunk: number;
  locator: string;
  text: string;
}

/** The sources a bot teaches from, oldest first, with the size of each stored file. */
export function listBotSources(prisma: PrismaClient, scope: BotSourceScope) {
  return prisma.botSource.findMany({
    where: { spaceId: scope.spaceId, botId: scope.botId, removedAt: null },
    orderBy: { createdAt: "asc" },
    include: { artifact: { select: { size: true } } },
  });
}

export async function hasReadyBotSource(prisma: PrismaClient, scope: BotSourceScope) {
  return (
    (await prisma.botSource.count({
      where: { spaceId: scope.spaceId, botId: scope.botId, status: "ready", removedAt: null },
    })) > 0
  );
}

export function sourceSearchTerms(query: string): string[] {
  const words = query.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
  return [...new Set(words)].slice(0, MAX_QUERY_TERMS);
}

/** About 400 characters of the text, starting just before the first query word in it. */
export function snippetAround(text: string, terms: readonly string[]): string {
  const lower = text.toLowerCase();
  const first = terms
    .map((term) => lower.indexOf(term))
    .filter((index) => index >= 0)
    .sort((a, b) => a - b)[0];
  const start = Math.max(0, (first ?? 0) - 80);
  const end = Math.min(text.length, start + SNIPPET_CHARS);
  return `${start > 0 ? "…" : ""}${text.slice(start, end).trim()}${end < text.length ? "…" : ""}`;
}

type HitRow = {
  id: string;
  sourceId: string;
  sourceName: string;
  ordinal: number;
  locator: string;
  text: string;
};

/** Keyword matches a search fuses with the chunks nearest in meaning. */
const FUSED_KEYWORD_CANDIDATES = 40;
/** Reciprocal rank fusion's damping: a hit's weight in each list is 1 / (k + rank). */
const RRF_K = 60;

/**
 * Ids from several rankings, best first by reciprocal rank fusion: each list adds
 * 1 / (k + rank) to an id, so one found high in either list, or fairly high in both, comes
 * first. Ties keep the order of the earlier list.
 */
export function fuseRankings(rankings: ReadonlyArray<readonly string[]>, k = RRF_K): string[] {
  const scores = new Map<string, number>();
  for (const ranking of rankings) {
    ranking.forEach((id, index) => {
      scores.set(id, (scores.get(id) ?? 0) + 1 / (k + index + 1));
    });
  }
  return [...scores].sort((a, b) => b[1] - a[1]).map(([id]) => id);
}

/**
 * The chunks that best answer a query, best first. Every word must match; when nothing does,
 * the chunks that match any word are returned, so a long question still finds something.
 * `nearest` (chunk ids closest in meaning, best first) is fused with the keyword matches, so a
 * passage that says the same thing in other words is found too.
 */
export async function searchBotSources(
  prisma: PrismaClient,
  scope: BotSourceScope,
  input: { query: string; sourceId?: string; limit: number; nearest?: readonly string[] },
): Promise<BotSourceHit[]> {
  const terms = sourceSearchTerms(input.query);
  const nearest = input.nearest ?? [];
  if (terms.length === 0 && nearest.length === 0) return [];
  const scoped = Prisma.sql`c."spaceId" = ${scope.spaceId} AND c."botId" = ${scope.botId}
      AND s."status" = 'ready' AND s."removedAt" IS NULL
      ${input.sourceId ? Prisma.sql`AND c."sourceId" = ${input.sourceId}` : Prisma.empty}`;
  const take = nearest.length > 0 ? Math.max(input.limit, FUSED_KEYWORD_CANDIDATES) : input.limit;
  const find = (tsquery: Prisma.Sql) => prisma.$queryRaw<HitRow[]>`
    SELECT c."id", c."sourceId", s."name" AS "sourceName", c."ordinal", c."locator", c."text"
    FROM "bot_source_chunks" c
    JOIN "bot_sources" s ON s."id" = c."sourceId"
    WHERE ${scoped}
      AND to_tsvector('simple', c."text") @@ ${tsquery}
    ORDER BY ts_rank_cd(to_tsvector('simple', c."text"), ${tsquery}) DESC, c."sourceId", c."ordinal"
    LIMIT ${take}`;
  let rows: HitRow[] = [];
  if (terms.length > 0) {
    rows = await find(Prisma.sql`plainto_tsquery('simple', ${terms.join(" ")})`);
    if (rows.length === 0 && terms.length > 1) {
      rows = await find(Prisma.sql`to_tsquery('simple', ${terms.join(" | ")})`);
    }
  }
  if (nearest.length > 0) {
    const order = fuseRankings([rows.map((row) => row.id), nearest]);
    const byId = new Map(rows.map((row) => [row.id, row]));
    const missing = order.filter((id) => !byId.has(id));
    if (missing.length > 0) {
      const found = await prisma.$queryRaw<HitRow[]>`
        SELECT c."id", c."sourceId", s."name" AS "sourceName", c."ordinal", c."locator", c."text"
        FROM "bot_source_chunks" c
        JOIN "bot_sources" s ON s."id" = c."sourceId"
        WHERE ${scoped} AND c."id" IN (${Prisma.join(missing)})`;
      for (const row of found) byId.set(row.id, row);
    }
    rows = order.flatMap((id) => byId.get(id) ?? []).slice(0, input.limit);
  }
  return rows.map((row) => ({
    sourceId: row.sourceId,
    sourceName: row.sourceName,
    chunk: row.ordinal + 1,
    locator: row.locator,
    snippet: snippetAround(row.text, terms),
  }));
}

/**
 * A source's text in order, from a position (page, slide or section) or a chunk number, up to
 * `maxChars`. `next` is the chunk to continue from when more of the range is left.
 */
export async function readBotSourceChunks(
  prisma: PrismaClient,
  scope: BotSourceScope,
  input: {
    sourceId: string;
    fromPosition?: number;
    toPosition?: number;
    fromChunk?: number;
    maxChars: number;
  },
): Promise<{
  source: { id: string; name: string } | null;
  chunks: BotSourceChunkText[];
  next?: number;
}> {
  const source = await prisma.botSource.findFirst({
    where: {
      id: input.sourceId,
      spaceId: scope.spaceId,
      botId: scope.botId,
      status: "ready",
      removedAt: null,
    },
    select: { id: true, name: true },
  });
  if (!source) return { source: null, chunks: [] };
  const rows = await prisma.botSourceChunk.findMany({
    where: {
      sourceId: source.id,
      ...(input.fromChunk === undefined ? {} : { ordinal: { gte: input.fromChunk - 1 } }),
      position: {
        ...(input.fromPosition === undefined || input.fromChunk !== undefined
          ? {}
          : { gte: input.fromPosition }),
        ...(input.toPosition === undefined ? {} : { lte: input.toPosition }),
      },
    },
    orderBy: { ordinal: "asc" },
    take: READ_LOOKAHEAD + 1,
    select: { ordinal: true, locator: true, text: true },
  });
  const chunks: BotSourceChunkText[] = [];
  let used = 0;
  let next: number | undefined;
  for (const row of rows) {
    // A chunk is never cut; the first one is returned even when it alone exceeds the cap.
    if (
      chunks.length > 0 &&
      (used + row.text.length > input.maxChars || chunks.length >= READ_LOOKAHEAD)
    ) {
      next = row.ordinal + 1;
      break;
    }
    used += row.text.length;
    chunks.push({ chunk: row.ordinal + 1, locator: row.locator, text: row.text });
  }
  return { source, chunks, next };
}

export interface BotSourceOutline {
  id: string;
  name: string;
  /** Pages or slides when the file has them, else the number of sections it was cut into. */
  size: { count: number; unit: "pages" | "sections" };
  /** One line per kept section: its locator and first meaningful line. */
  text: string;
  /** Sections the outline covers, and how many of them it leaves out to stay within its cap. */
  total: number;
  omitted: number;
}

const OUTLINE_LINE_CHARS = 80;
const OUTLINE_PROBE_LINES = 3;
/** The share of an outline's budget kept for the opening sections, where titles and contents sit. */
const OUTLINE_HEAD_SHARE = 0.3;
const OUTLINE_PREVIEW_CHARS = 400;

function outlineLines(text: string): string[] {
  const lines: string[] = [];
  for (const raw of text.split("\n")) {
    const line = raw.replace(/\s+/g, " ").trim();
    // A bare page number or bullet is not a title.
    if (!/\p{L}{2}/u.test(line)) continue;
    lines.push(
      line.length > OUTLINE_LINE_CHARS ? `${line.slice(0, OUTLINE_LINE_CHARS - 1)}…` : line,
    );
    if (lines.length === OUTLINE_PROBE_LINES) break;
  }
  return lines;
}

/** The entries of a source's outline in order, one per section that has a title-like line. */
function outlineEntries(chunks: ReadonlyArray<{ locator: string; text: string }>): string[] {
  const entries: string[] = [];
  let previousLocator: string | undefined;
  let previousLine: string | undefined;
  for (const chunk of chunks) {
    // The pieces of one long page or section share a locator and are one entry.
    if (chunk.locator === previousLocator) continue;
    const candidates = outlineLines(chunk.text);
    // A running header repeated on every page says nothing: look for the next line instead.
    const line = candidates.find((candidate) => candidate !== previousLine);
    if (line === undefined) continue;
    previousLocator = chunk.locator;
    previousLine = line;
    // A heading section starts with its heading, which is already the locator.
    entries.push(line === chunk.locator ? line : `${chunk.locator}: ${line}`);
  }
  return entries;
}

/**
 * A compact outline of a source from its chunks in order. When it would exceed `maxChars`, the
 * opening sections stay (a share of the budget) and the rest is sampled evenly across the file.
 */
export function buildSourceOutline(
  chunks: ReadonlyArray<{ locator: string; text: string }>,
  maxChars: number,
): { text: string; total: number; omitted: number } {
  const entries = outlineEntries(chunks);
  const total = entries.length;
  const cost = (entry: string) => entry.length + 1;
  const sum = (list: readonly string[]) => list.reduce((acc, entry) => acc + cost(entry), 0);
  if (sum(entries) <= maxChars) return { text: entries.join("\n"), total, omitted: 0 };

  const note = (shown: number) =>
    `(${total - shown} of ${total} sections omitted; sampled evenly after the opening ones)`;
  const budget = maxChars - note(0).length - 1;
  const head: string[] = [];
  let headUsed = 0;
  for (const entry of entries) {
    if (head.length > 0 && headUsed + cost(entry) > budget * OUTLINE_HEAD_SHARE) break;
    head.push(entry);
    headUsed += cost(entry);
  }
  const rest = entries.slice(head.length);
  const restBudget = budget - headUsed;
  let picks = Math.min(rest.length, Math.floor(restBudget / (sum(rest) / rest.length)));
  let sampled: string[] = [];
  for (; picks >= 0; picks -= 1) {
    sampled = Array.from({ length: picks }, (_, i) => rest[Math.floor((i * rest.length) / picks)]!);
    if (sum(sampled) <= restBudget) break;
  }
  const kept = [...head, ...sampled];
  return { text: [...kept, note(kept.length)].join("\n"), total, omitted: total - kept.length };
}

/**
 * Compact outlines of ready sources, built from their stored text: nothing is read by the model
 * and nothing is parsed again. Sources come back in the order asked for.
 */
export async function botSourceOutlines(
  prisma: Prisma.TransactionClient,
  scope: BotSourceScope,
  sourceIds: readonly string[],
  maxChars: number,
): Promise<BotSourceOutline[]> {
  if (sourceIds.length === 0) return [];
  const sources = await prisma.botSource.findMany({
    where: {
      id: { in: [...sourceIds] },
      spaceId: scope.spaceId,
      botId: scope.botId,
      status: "ready",
      removedAt: null,
    },
    select: { id: true, name: true, pageCount: true, chunkCount: true },
  });
  const rows = await prisma.$queryRaw<Array<{ sourceId: string; locator: string; text: string }>>`
    SELECT c."sourceId", c."locator", left(c."text", ${OUTLINE_PREVIEW_CHARS}) AS "text"
    FROM "bot_source_chunks" c
    WHERE c."spaceId" = ${scope.spaceId} AND c."botId" = ${scope.botId}
      AND c."sourceId" IN (${Prisma.join([...sourceIds])})
    ORDER BY c."sourceId", c."ordinal"`;
  const chunksBySource = new Map<string, typeof rows>();
  for (const row of rows) {
    const chunks = chunksBySource.get(row.sourceId) ?? [];
    chunks.push(row);
    chunksBySource.set(row.sourceId, chunks);
  }
  const byId = new Map(sources.map((source) => [source.id, source]));
  return sourceIds.flatMap((id) => {
    const source = byId.get(id);
    if (!source) return [];
    const outline = buildSourceOutline(chunksBySource.get(id) ?? [], maxChars);
    return [
      {
        id,
        name: source.name,
        size:
          source.pageCount === null
            ? { count: source.chunkCount, unit: "sections" as const }
            : { count: source.pageCount, unit: "pages" as const },
        ...outline,
      },
    ];
  });
}

/**
 * Records a parsed source's chunks and marks it ready, or leaves it alone when it is gone.
 * `onText` runs in the same transaction when the source has text, to queue work on it.
 */
export async function saveParsedBotSource(
  prisma: PrismaClient,
  sourceId: string,
  parsed: {
    chunks: ReadonlyArray<{ position: number; locator: string; text: string }>;
    pageCount: number | null;
    needsOcrPages: number;
  },
  onText?: (tx: Prisma.TransactionClient, source: { id: string; botId: string }) => Promise<void>,
): Promise<boolean> {
  return runAsSystem("save the parsed text of a bot source", () =>
    prisma.$transaction(
      async (tx) => {
        const source = await tx.botSource.findUnique({
          where: { id: sourceId },
          select: { spaceId: true, botId: true },
        });
        if (!source) return false;
        await tx.botSourceChunk.deleteMany({ where: { sourceId } });
        for (let start = 0; start < parsed.chunks.length; start += INSERT_BATCH) {
          await tx.botSourceChunk.createMany({
            data: parsed.chunks.slice(start, start + INSERT_BATCH).map((chunk, index) => ({
              ...chunk,
              ordinal: start + index,
              sourceId,
              spaceId: source.spaceId,
              botId: source.botId,
            })),
          });
        }
        const noText = parsed.chunks.length === 0;
        await tx.botSource.update({
          where: { id: sourceId },
          data: {
            status: noText ? "failed" : "ready",
            error: noText
              ? parsed.needsOcrPages > 0
                ? "No text to read. Scanned pages and images need OCR, which is not available yet."
                : "No text was found in this file."
              : null,
            pageCount: parsed.pageCount,
            needsOcrPages: parsed.needsOcrPages,
            chunkCount: parsed.chunks.length,
          },
        });
        if (!noText) await onText?.(tx, { id: sourceId, botId: source.botId });
        return true;
      },
      { timeout: 60_000 },
    ),
  );
}

export async function failBotSource(prisma: PrismaClient, sourceId: string, error: string) {
  await runAsSystem("mark a bot source as failed", () =>
    prisma.botSource.updateMany({ where: { id: sourceId }, data: { status: "failed", error } }),
  );
}

/**
 * Hides a source from the bot and the list at once and drops its text. A file the bot already
 * reviewed (`reviewed`) stays as a row until the next review has dropped its notes; any other
 * is not referenced by anything and can be deleted with its file. Null when it is not there
 * or already removed. `reviewJob` runs in the same transaction so the notes cleanup is not lost.
 */
export async function removeBotSource(
  prisma: PrismaClient,
  scope: BotSourceScope,
  input: { sourceId: string; reviewJob: (tx: Prisma.TransactionClient) => Promise<void> },
): Promise<{ artifactId: string; reviewed: boolean } | null> {
  return prisma.$transaction(async (tx) => {
    // One statement, so a review claiming the file at the same moment sees it removed or not.
    const [removed] = await tx.$queryRaw<
      Array<{ artifactId: string; analyzedAt: Date | null; status: string }>
    >`UPDATE "bot_sources" SET "removedAt" = now()
      WHERE "id" = ${input.sourceId} AND "spaceId" = ${scope.spaceId} AND "botId" = ${scope.botId}
        AND "removedAt" IS NULL
      RETURNING "artifactId", "analyzedAt", "status"`;
    if (!removed) return null;
    await tx.botSourceChunk.deleteMany({ where: { sourceId: input.sourceId } });
    const reviewed = removed.analyzedAt !== null && removed.status === "ready";
    if (reviewed) await input.reviewJob(tx);
    return { artifactId: removed.artifactId, reviewed };
  });
}

export interface BotSourceReview {
  /** Read since the last review. */
  added: Array<{ id: string; name: string }>;
  /** Removed after the bot reviewed them, so their notes should go. */
  removed: Array<{ name: string }>;
  /** Could not be read since the last review. */
  failed: Array<{ name: string; error: string | null }>;
}

type ClaimedRow = { id: string; name: string; status: string; error: string | null };

/**
 * Takes the changes the bot has not reviewed yet and marks them reviewed, in one statement each so
 * two reviews never take the same file. Nothing is taken, and nothing is marked, when no file was
 * added or removed. A removed file's mark is cleared (it is no longer a reviewed file): what is
 * left of it is a row waiting for its file to be deleted.
 */
export async function claimBotSourceReview(
  tx: Prisma.TransactionClient,
  scope: BotSourceScope,
): Promise<BotSourceReview | null> {
  const added = await tx.$queryRaw<ClaimedRow[]>`UPDATE "bot_sources" SET "analyzedAt" = now()
    WHERE "spaceId" = ${scope.spaceId} AND "botId" = ${scope.botId}
      AND "status" = 'ready' AND "analyzedAt" IS NULL AND "removedAt" IS NULL
    RETURNING "id", "name", "status", "error"`;
  const removed = await tx.$queryRaw<ClaimedRow[]>`UPDATE "bot_sources" SET "analyzedAt" = NULL
    WHERE "spaceId" = ${scope.spaceId} AND "botId" = ${scope.botId}
      AND "status" = 'ready' AND "analyzedAt" IS NOT NULL AND "removedAt" IS NOT NULL
    RETURNING "id", "name", "status", "error"`;
  if (added.length === 0 && removed.length === 0) return null;
  const failed = await tx.$queryRaw<ClaimedRow[]>`UPDATE "bot_sources" SET "analyzedAt" = now()
    WHERE "spaceId" = ${scope.spaceId} AND "botId" = ${scope.botId}
      AND "status" = 'failed' AND "analyzedAt" IS NULL AND "removedAt" IS NULL
    RETURNING "id", "name", "status", "error"`;
  return {
    added: added.map(({ id, name }) => ({ id, name })),
    removed: removed.map(({ name }) => ({ name })),
    failed: failed.map(({ name, error }) => ({ name, error })),
  };
}

export type BotSourceRow = Awaited<ReturnType<typeof listBotSources>>[number];
