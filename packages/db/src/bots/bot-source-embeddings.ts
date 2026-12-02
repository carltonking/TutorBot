import type { PrismaClient } from "../database/client.js";
import { Prisma } from "../database/client.js";
import type { BotSourceScope } from "./bot-sources.js";

const LITTLE_ENDIAN = new Uint8Array(new Uint16Array([1]).buffer)[0] === 1;

/** A vector as stored: its float32s, little-endian. */
export function encodeEmbedding(vector: Float32Array): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(vector.length * 4);
  const view = new DataView(bytes.buffer);
  for (let i = 0; i < vector.length; i++) view.setFloat32(i * 4, vector[i]!, true);
  return bytes;
}

/** Writes a stored vector into `into` at `offset`; false when it does not have `dimensions` values. */
export function decodeEmbeddingInto(
  bytes: Uint8Array,
  dimensions: number,
  into: Float32Array,
  offset: number,
): boolean {
  if (bytes.byteLength !== dimensions * 4) return false;
  if (LITTLE_ENDIAN) {
    new Uint8Array(into.buffer, into.byteOffset + offset * 4, bytes.byteLength).set(bytes);
  } else {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    for (let i = 0; i < dimensions; i++) into[offset + i] = view.getFloat32(i * 4, true);
  }
  return true;
}

export function decodeEmbedding(bytes: Uint8Array, dimensions: number): Float32Array | null {
  const vector = new Float32Array(dimensions);
  return decodeEmbeddingInto(bytes, dimensions, vector, 0) ? vector : null;
}

/** A bot's chunk vectors of one model, row after row in `vectors`. */
export interface BotSourceVectors {
  chunkIds: string[];
  sourceIds: string[];
  dimensions: number;
  vectors: Float32Array;
}

/**
 * Changes whenever the bot's vectors of `model` do: chunks are only ever added, embedded or
 * deleted, and a re-read source gets new chunk ids.
 */
export async function botSourceVectorsVersion(
  prisma: PrismaClient,
  scope: BotSourceScope,
  model: string,
): Promise<{ count: number; version: string }> {
  const [row] = await prisma.$queryRaw<Array<{ count: number; idSum: string }>>`
    SELECT count(*)::int AS "count", coalesce(sum(hashtext(c."id")::bigint), 0)::text AS "idSum"
    FROM "bot_source_chunks" c
    WHERE c."spaceId" = ${scope.spaceId} AND c."botId" = ${scope.botId}
      AND c."embeddingModel" = ${model} AND c."embedding" IS NOT NULL`;
  const count = row?.count ?? 0;
  return { count, version: `${count}:${row?.idSum ?? "0"}` };
}

/** Every vector of `model` the bot's chunks have; one of the wrong size is left out. */
export async function loadBotSourceVectors(
  prisma: PrismaClient,
  scope: BotSourceScope,
  model: string,
  dimensions: number,
): Promise<BotSourceVectors> {
  const rows = await prisma.$queryRaw<
    Array<{ id: string; sourceId: string; embedding: Uint8Array }>
  >`
    SELECT c."id", c."sourceId", c."embedding"
    FROM "bot_source_chunks" c
    WHERE c."spaceId" = ${scope.spaceId} AND c."botId" = ${scope.botId}
      AND c."embeddingModel" = ${model} AND c."embedding" IS NOT NULL`;
  const vectors = new Float32Array(rows.length * dimensions);
  const chunkIds: string[] = [];
  const sourceIds: string[] = [];
  for (const row of rows) {
    if (!decodeEmbeddingInto(row.embedding, dimensions, vectors, chunkIds.length * dimensions)) {
      continue;
    }
    chunkIds.push(row.id);
    sourceIds.push(row.sourceId);
  }
  return {
    chunkIds,
    sourceIds,
    dimensions,
    vectors: vectors.subarray(0, chunkIds.length * dimensions),
  };
}

/**
 * The next chunks of a ready source without a vector of `model`, in order, with the source's
 * bot and name. Null when the source is gone, removed or not ready.
 */
export async function sourceChunksToEmbed(
  prisma: PrismaClient,
  sourceId: string,
  model: string,
  take: number,
): Promise<{
  botId: string;
  name: string;
  chunks: Array<{ id: string; locator: string; text: string }>;
} | null> {
  const source = await prisma.botSource.findFirst({
    where: { id: sourceId, status: "ready", removedAt: null },
    select: { botId: true, name: true },
  });
  if (!source) return null;
  const chunks = await prisma.botSourceChunk.findMany({
    where: {
      sourceId,
      OR: [{ embedding: null }, { embeddingModel: null }, { embeddingModel: { not: model } }],
    },
    orderBy: { ordinal: "asc" },
    take,
    select: { id: true, locator: true, text: true },
  });
  return { ...source, chunks };
}

export async function saveSourceChunkEmbeddings(
  prisma: PrismaClient,
  model: string,
  embeddings: ReadonlyArray<{ chunkId: string; vector: Float32Array }>,
): Promise<void> {
  if (embeddings.length === 0) return;
  await prisma.$executeRaw`
    UPDATE "bot_source_chunks" c SET "embedding" = v."embedding", "embeddingModel" = ${model}
    FROM (VALUES ${Prisma.join(
      embeddings.map(
        ({ chunkId, vector }) => Prisma.sql`(${chunkId}, ${encodeEmbedding(vector)}::bytea)`,
      ),
    )}) AS v("id", "embedding")
    WHERE c."id" = v."id"`;
}

/** Ready sources with chunks that have no vector of `model` yet, with their bots. */
export function sourcesMissingEmbeddings(
  prisma: PrismaClient,
  model: string,
  take: number,
): Promise<Array<{ id: string; botId: string }>> {
  return prisma.$queryRaw`
    SELECT s."id", s."botId" FROM "bot_sources" s
    WHERE s."status" = 'ready' AND s."removedAt" IS NULL
      AND EXISTS (
        SELECT 1 FROM "bot_source_chunks" c
        WHERE c."sourceId" = s."id"
          AND (c."embedding" IS NULL OR c."embeddingModel" IS DISTINCT FROM ${model})
      )
    ORDER BY s."createdAt"
    LIMIT ${take}`;
}
