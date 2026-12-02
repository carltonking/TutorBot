import { PrismaPg } from "@prisma/adapter-pg";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PrismaClient } from "../database/client.js";
import {
  botSourceVectorsVersion,
  loadBotSourceVectors,
  saveSourceChunkEmbeddings,
  sourceChunksToEmbed,
  sourcesMissingEmbeddings,
} from "./bot-source-embeddings.js";
import { searchBotSources } from "./bot-sources.js";

// Temporary synthetic tables shadow product tables, so no real course content is touched.
const enabled = process.env.VERIFY_DATABASE && process.env.DATABASE_URL;
const postgres = enabled ? describe : describe.skip;
postgres("bot source embeddings (PostgreSQL)", () => {
  let pool: Pool;
  let prisma: PrismaClient;
  const scope = { spaceId: "space-1", botId: "bot-1" };
  const unit = (...values: number[]) => new Float32Array(values);
  beforeAll(async () => {
    pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 1 });
    prisma = new PrismaClient({ adapter: new PrismaPg(pool, { schema: "pg_temp" }) });
    await pool.query(`
      CREATE TEMP TABLE bot_sources (id text PRIMARY KEY, "spaceId" text, "botId" text, name text,
        status text, "removedAt" timestamptz, "createdAt" timestamptz DEFAULT now());
      CREATE TEMP TABLE bot_source_chunks (id text PRIMARY KEY, "spaceId" text, "botId" text,
        "sourceId" text, ordinal integer, position integer, locator text, text text,
        embedding bytea, "embeddingModel" text);
      INSERT INTO bot_sources (id, "spaceId", "botId", name, status) VALUES
        ('s1','space-1','bot-1','Calculus.pdf','ready'),
        ('s2','space-1','bot-1','Draft.pdf','parsing'),
        ('s3','space-2','bot-2','Other.pdf','ready');
      INSERT INTO bot_source_chunks (id, "spaceId", "botId", "sourceId", ordinal, position, locator, text) VALUES
        ('c1','space-1','bot-1','s1',0,1,'p. 1','A table of values for the rate of change.'),
        ('c2','space-1','bot-1','s1',1,2,'p. 2','The derivative measures how fast f changes.'),
        ('c3','space-1','bot-1','s1',2,3,'p. 3','The integral gives the area under a curve.'),
        ('c4','space-1','bot-1','s2',0,1,'p. 1','A draft about how fast things change.'),
        ('c5','space-2','bot-2','s3',0,1,'p. 1','Another bot on how fast f changes.');
    `);
  });
  afterAll(async () => {
    await prisma?.$disconnect();
    await pool?.end();
  });

  it("stores vectors of a model and loads back only the bot's own of that model", async () => {
    const missing = await sourcesMissingEmbeddings(prisma, "m1", 10);
    expect(missing.sort((a, b) => a.id.localeCompare(b.id))).toEqual([
      { id: "s1", botId: "bot-1" },
      { id: "s3", botId: "bot-2" },
    ]);
    const before = await botSourceVectorsVersion(prisma, scope, "m1");
    await saveSourceChunkEmbeddings(prisma, "m1", [
      { chunkId: "c1", vector: unit(1, 0) },
      { chunkId: "c2", vector: unit(0, 1) },
    ]);
    await saveSourceChunkEmbeddings(prisma, "m0", [{ chunkId: "c3", vector: unit(1, 0) }]);
    await saveSourceChunkEmbeddings(prisma, "m1", [{ chunkId: "c5", vector: unit(0, 1) }]);

    const after = await botSourceVectorsVersion(prisma, scope, "m1");
    expect(after.count).toBe(2);
    expect(after.version).not.toBe(before.version);
    const loaded = await loadBotSourceVectors(prisma, scope, "m1", 2);
    const byId = Object.fromEntries(
      loaded.chunkIds.map((id, row) => [id, [...loaded.vectors.subarray(row * 2, row * 2 + 2)]]),
    );
    expect(byId).toEqual({ c1: [1, 0], c2: [0, 1] });
    expect(loaded.sourceIds).toEqual(["s1", "s1"]);
    // A vector of an older model is due again.
    expect((await sourceChunksToEmbed(prisma, "s1", "m1", 10))?.chunks).toEqual([
      { id: "c3", locator: "p. 3", text: "The integral gives the area under a curve." },
    ]);
    expect(await sourceChunksToEmbed(prisma, "s2", "m1", 10)).toBeNull();
  });

  it("fuses passages near in meaning with keyword matches, in this bot's ready sources", async () => {
    const hits = await searchBotSources(prisma, scope, {
      query: "rate of change",
      limit: 8,
      nearest: ["c4", "c2", "c5", "c1"],
    });
    expect(hits.map((hit) => [hit.sourceName, hit.locator])).toEqual([
      ["Calculus.pdf", "p. 1"],
      ["Calculus.pdf", "p. 2"],
    ]);
    expect(hits[1]?.snippet).toBe("The derivative measures how fast f changes.");
  });

  it("finds a passage by meaning alone when no word matches", async () => {
    const hits = await searchBotSources(prisma, scope, {
      query: "velocity",
      sourceId: "s1",
      limit: 1,
      nearest: ["c2", "c3"],
    });
    expect(hits.map((hit) => hit.chunk)).toEqual([2]);
  });
});
