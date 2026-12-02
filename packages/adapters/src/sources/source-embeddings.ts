import type { JobPublisher, TextEmbeddingProvider } from "@rakazo/adapter-kit";
import { deadlineSignal, withAbort } from "@rakazo/core";
import type { BotSourceScope, BotSourceVectors, PrismaClient } from "@rakazo/db";
import {
  botSourceVectorsVersion,
  loadBotSourceVectors,
  runAsSystem,
  saveSourceChunkEmbeddings,
  sourceChunksToEmbed,
  sourcesMissingEmbeddings,
} from "@rakazo/db";

/** Chunks one embed job does before it hands the rest to the next, so no job holds a slot long. */
const CHUNKS_PER_JOB = 256;
/** Chunks embedded and saved together, so a stopped job keeps most of its work. */
const SAVE_BATCH = 32;
/** Chunks nearest in meaning a search fuses with its keyword matches. */
const NEAREST_CANDIDATES = 40;
/** Bots whose vectors stay in memory between searches, least recently searched dropped first. */
const CACHED_BOTS = 4;
/**
 * How long a search waits for its query's vector. Only the first search in a process loads the
 * model (or downloads it, once): past this it answers by keyword while the load goes on.
 */
const QUERY_WAIT_MS = 5_000;
const SWEEP_INTERVAL_MS = 10 * 60_000;
const SWEEP_SOURCES = 200;

export function sourcesEmbedJob(source: { id: string; botId: string }) {
  return {
    name: "sources.embed" as const,
    payload: { sourceId: source.id },
    replaceKey: `sources-embed:${source.id}`,
    // A bot's files are embedded one at a time, so a folder of them never takes every CPU.
    queueName: `sources-embed:${source.botId}`,
  };
}

/** What the model reads for a chunk: the file and place it is from, then its text. */
export function chunkEmbeddingText(
  sourceName: string,
  locator: string,
  text: string,
  maxChars: number,
): string {
  return `${sourceName} (${locator})\n${text}`.slice(0, maxChars);
}

/**
 * The `take` rows of `vectors` most similar to `query`, best first. Vectors are unit length,
 * so the dot product is the cosine similarity. `keep` leaves rows out before ranking.
 */
export function nearestRows(
  vectors: Float32Array,
  dimensions: number,
  query: Float32Array,
  take: number,
  keep: (row: number) => boolean = () => true,
): number[] {
  const rows: number[] = [];
  const scores: number[] = [];
  const count = vectors.length / dimensions;
  for (let row = 0; row < count; row++) {
    if (!keep(row)) continue;
    let score = 0;
    const base = row * dimensions;
    for (let i = 0; i < dimensions; i++) score += vectors[base + i]! * query[i]!;
    if (rows.length === take && score <= scores[take - 1]!) continue;
    let at = rows.length === take ? take - 1 : rows.length;
    while (at > 0 && scores[at - 1]! < score) {
      rows[at] = rows[at - 1]!;
      scores[at] = scores[at - 1]!;
      at--;
    }
    rows[at] = row;
    scores[at] = score;
  }
  return rows;
}

/**
 * Stores the meaning of course text and finds the passages nearest a query, keeping the
 * vectors of recently searched bots in memory.
 */
export class SourceEmbeddings {
  private readonly cache = new Map<
    string,
    { version: string; vectors: Promise<BotSourceVectors> }
  >();

  constructor(readonly provider: TextEmbeddingProvider) {}

  /**
   * Embeds the next chunks of a source that have no vector of the current model. Returns the
   * source when chunks may be left for another job, else null.
   */
  async embedNext(
    prisma: PrismaClient,
    sourceId: string,
  ): Promise<{ id: string; botId: string } | null> {
    const { model, maxChars } = this.provider;
    const next = await runAsSystem("read course text to embed", () =>
      sourceChunksToEmbed(prisma, sourceId, model, CHUNKS_PER_JOB),
    );
    if (!next) return null;
    for (let start = 0; start < next.chunks.length; start += SAVE_BATCH) {
      const batch = next.chunks.slice(start, start + SAVE_BATCH);
      const vectors = await this.provider.embed(
        batch.map((chunk) => chunkEmbeddingText(next.name, chunk.locator, chunk.text, maxChars)),
        "passage",
      );
      await runAsSystem("save the meaning of course text", () =>
        saveSourceChunkEmbeddings(
          prisma,
          model,
          batch.map((chunk, index) => ({ chunkId: chunk.id, vector: vectors[index]! })),
        ),
      );
    }
    return next.chunks.length === CHUNKS_PER_JOB ? { id: sourceId, botId: next.botId } : null;
  }

  /**
   * Ids of the bot's chunks nearest the query in meaning, best first; empty while the bot has
   * no vectors, without loading the model.
   */
  async nearestChunks(
    prisma: PrismaClient,
    scope: BotSourceScope,
    query: string,
    sourceId?: string,
  ): Promise<string[]> {
    const { model, dimensions } = this.provider;
    const { count, version } = await botSourceVectorsVersion(prisma, scope, model);
    if (count === 0) return [];
    const key = `${scope.spaceId}/${scope.botId}`;
    let cached = this.cache.get(key);
    this.cache.delete(key);
    if (cached?.version !== version) {
      cached = { version, vectors: loadBotSourceVectors(prisma, scope, model, dimensions) };
    }
    this.cache.set(key, cached);
    for (const old of this.cache.keys()) {
      if (this.cache.size <= CACHED_BOTS) break;
      this.cache.delete(old);
    }
    const entry = cached;
    const [bot, [queryVector]] = await Promise.all([
      entry.vectors.catch((error: unknown) => {
        if (this.cache.get(key) === entry) this.cache.delete(key);
        throw error;
      }),
      withAbort(this.provider.embed([query], "query"), deadlineSignal(QUERY_WAIT_MS)),
    ]);
    if (!queryVector) return [];
    const rows = nearestRows(
      bot.vectors,
      bot.dimensions,
      queryVector,
      NEAREST_CANDIDATES,
      sourceId ? (row) => bot.sourceIds[row] === sourceId : undefined,
    );
    return rows.map((row) => bot.chunkIds[row]!);
  }
}

/**
 * The safety net for embedding: queues an embed job for each ready source with text that has
 * no vector of the current model, which covers files added before embedding existed, a job
 * that gave up, and a change of model. Runs on the reconciler's first pass and every ten
 * minutes after; a source whose job is still queued keeps it.
 */
export function createSourceEmbeddingSweep(deps: {
  prisma: PrismaClient;
  jobs: Pick<JobPublisher, "enqueue">;
  model: string;
}): () => Promise<void> {
  let lastRun: number | undefined;
  return async () => {
    const now = Date.now();
    if (lastRun !== undefined && now - lastRun < SWEEP_INTERVAL_MS) return;
    lastRun = now;
    const sources = await runAsSystem("find course files to embed", () =>
      sourcesMissingEmbeddings(deps.prisma, deps.model, SWEEP_SOURCES),
    );
    for (const source of sources) {
      await deps.jobs.enqueue({ ...sourcesEmbedJob(source), keepExisting: true });
    }
  };
}
