import { readFileSync } from "node:fs";
import { PrismaPg } from "@prisma/adapter-pg";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PrismaClient } from "../database/client.js";
import {
  botSourceOutlines,
  claimBotSourceReview,
  hasReadyBotSource,
  readBotSourceChunks,
  searchBotSources,
} from "./bot-sources.js";

// Temporary synthetic tables shadow product tables, so no real course content is touched.
const enabled = process.env.VERIFY_DATABASE && process.env.DATABASE_URL;
const postgres = enabled ? describe : describe.skip;
postgres("bot sources (PostgreSQL)", () => {
  let pool: Pool;
  let prisma: PrismaClient;
  const scope = { spaceId: "space-1", botId: "bot-1" };
  beforeAll(async () => {
    // The migration's own index statement, so the queried expression cannot drift from it.
    const searchIndex = readFileSync(
      new URL("../../prisma/migrations/20270106120000_bot_sources/migration.sql", import.meta.url),
      "utf8",
    ).match(/CREATE INDEX "bot_source_chunks_search_idx"[^;]*;/)![0];
    pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 1 });
    prisma = new PrismaClient({ adapter: new PrismaPg(pool, { schema: "pg_temp" }) });
    await pool.query(`
      CREATE TEMP TABLE bot_sources (id text PRIMARY KEY, "spaceId" text, "botId" text, name text,
        status text, error text, "analyzedAt" timestamptz, "removedAt" timestamptz,
        "createdAt" timestamptz DEFAULT now(), "pageCount" integer, "chunkCount" integer DEFAULT 0);
      CREATE TEMP TABLE bot_source_chunks (id text PRIMARY KEY, "spaceId" text, "botId" text,
        "sourceId" text, ordinal integer, position integer, locator text, text text);
      ${searchIndex}
      INSERT INTO bot_sources (id, "spaceId", "botId", name, status) VALUES
        ('s1','space-1','bot-1','Biology.pdf','ready'),
        ('s2','space-1','bot-1','Chemistry.pptx','ready'),
        ('s3','space-1','bot-1','Parsing.pdf','parsing'),
        ('s4','space-2','bot-9','Other.pdf','ready');
      INSERT INTO bot_sources (id, "spaceId", "botId", name, status, error, "analyzedAt", "removedAt") VALUES
        ('n1','space-3','bot-3','New.pdf','ready',NULL,NULL,NULL),
        ('n2','space-3','bot-3','Reviewed.pdf','ready',NULL,now(),NULL),
        ('n3','space-3','bot-3','RemovedUnreviewed.pdf','ready',NULL,NULL,now()),
        ('n4','space-3','bot-3','RemovedReviewed.pdf','ready',NULL,now(),now()),
        ('n5','space-3','bot-3','Broken.pdf','failed','No text was found in this file.',NULL,NULL),
        ('n6','space-3','bot-3','Reading.pdf','parsing',NULL,NULL,NULL),
        ('f1','space-4','bot-4','Broken.pdf','failed','No text.',NULL,NULL),
        ('x1','space-5','bot-5','Gone.pdf','ready',NULL,now(),now());
      INSERT INTO bot_source_chunks VALUES
        ('c7','space-5','bot-5','x1',0,1,'p. 1','Mitochondria in a removed file.'),
        ('c1','space-1','bot-1','s1',0,1,'p. 1','Mitochondria produce ATP through cellular respiration.'),
        ('c2','space-1','bot-1','s1',1,2,'p. 2','Chloroplasts run photosynthesis and make glucose.'),
        ('c3','space-1','bot-1','s1',2,2,'p. 2','More on photosynthesis: the light reactions.'),
        ('c4','space-1','bot-1','s2',0,4,'slide 4','ATP is the energy currency in a reaction.'),
        ('c5','space-1','bot-1','s3',0,1,'p. 1','Unfinished mitochondria notes.'),
        ('c6','space-2','bot-9','s4',0,1,'p. 1','Mitochondria in another bot.');
    `);
  });
  afterAll(async () => {
    await prisma?.$disconnect();
    await pool?.end();
  });

  it("outlines ready sources in the order asked, from their own bot only", async () => {
    await pool.query(
      `UPDATE bot_sources SET "pageCount" = 2, "chunkCount" = 3 WHERE id = 's1';
       UPDATE bot_sources SET "chunkCount" = 1 WHERE id = 's2'`,
    );
    const outlines = await botSourceOutlines(prisma, scope, ["s2", "s1", "s3", "s4"], 1_500);
    expect(
      outlines.map(({ id, name, size, text, total, omitted }) => ({
        id,
        name,
        size,
        text,
        total,
        omitted,
      })),
    ).toEqual([
      {
        id: "s2",
        name: "Chemistry.pptx",
        size: { count: 1, unit: "sections" },
        text: "slide 4: ATP is the energy currency in a reaction.",
        total: 1,
        omitted: 0,
      },
      {
        id: "s1",
        name: "Biology.pdf",
        size: { count: 2, unit: "pages" },
        text: "p. 1: Mitochondria produce ATP through cellular respiration.\np. 2: Chloroplasts run photosynthesis and make glucose.",
        total: 2,
        omitted: 0,
      },
    ]);
    expect(await botSourceOutlines(prisma, scope, [], 1_500)).toEqual([]);
  });

  it("finds ranked chunks with their source and location, only in this bot's ready sources", async () => {
    const hits = await searchBotSources(prisma, scope, { query: "mitochondria ATP", limit: 8 });
    expect(hits.map(({ sourceName, locator, chunk }) => [sourceName, locator, chunk])).toEqual([
      ["Biology.pdf", "p. 1", 1],
    ]);
    expect(hits[0]?.snippet).toContain("Mitochondria produce ATP");
  });

  it("falls back to any word when no chunk has all of them, and can narrow to one source", async () => {
    const any = await searchBotSources(prisma, scope, { query: "photosynthesis ATP", limit: 8 });
    expect(any.map((hit) => hit.sourceName).sort()).toEqual([
      "Biology.pdf",
      "Biology.pdf",
      "Biology.pdf",
      "Chemistry.pptx",
    ]);
    const narrowed = await searchBotSources(prisma, scope, {
      query: "ATP",
      sourceId: "s2",
      limit: 8,
    });
    expect(narrowed.map((hit) => hit.locator)).toEqual(["slide 4"]);
    expect(await searchBotSources(prisma, scope, { query: "!!!", limit: 8 })).toEqual([]);
  });

  it("reads a position range in order and says where to continue when the cap stops it", async () => {
    const page2 = await readBotSourceChunks(prisma, scope, {
      sourceId: "s1",
      fromPosition: 2,
      toPosition: 2,
      maxChars: 8_000,
    });
    expect(page2.chunks.map((chunk) => chunk.chunk)).toEqual([2, 3]);
    expect(page2.next).toBeUndefined();
    const capped = await readBotSourceChunks(prisma, scope, { sourceId: "s1", maxChars: 60 });
    expect(capped.chunks.map((chunk) => chunk.chunk)).toEqual([1]);
    expect(capped.next).toBe(2);
    const rest = await readBotSourceChunks(prisma, scope, {
      sourceId: "s1",
      fromChunk: capped.next,
      maxChars: 8_000,
    });
    expect(rest.chunks.map((chunk) => chunk.chunk)).toEqual([2, 3]);
  });

  it("refuses a source of another bot or one still parsing", async () => {
    for (const sourceId of ["s3", "s4"]) {
      expect(
        (await readBotSourceChunks(prisma, scope, { sourceId, maxChars: 100 })).source,
      ).toBeNull();
    }
  });

  it("hides a removed source from search, reading and the offer check", async () => {
    const removedScope = { spaceId: "space-5", botId: "bot-5" };
    expect(
      await searchBotSources(prisma, removedScope, { query: "mitochondria", limit: 8 }),
    ).toEqual([]);
    expect(
      (await readBotSourceChunks(prisma, removedScope, { sourceId: "x1", maxChars: 100 })).source,
    ).toBeNull();
    expect(await hasReadyBotSource(prisma, removedScope)).toBe(false);
  });

  it("takes only the files not reviewed yet, once, and clears a removed file's mark", async () => {
    const review = await prisma.$transaction((tx) =>
      claimBotSourceReview(tx, { spaceId: "space-3", botId: "bot-3" }),
    );
    expect(review).toEqual({
      added: [{ id: "n1", name: "New.pdf" }],
      removed: [{ name: "RemovedReviewed.pdf" }],
      failed: [{ name: "Broken.pdf", error: "No text was found in this file." }],
    });
    expect(
      await prisma.$transaction((tx) =>
        claimBotSourceReview(tx, { spaceId: "space-3", botId: "bot-3" }),
      ),
    ).toBeNull();
  });

  it("leaves an unreadable file unreported until something else changes", async () => {
    const failedOnly = { spaceId: "space-4", botId: "bot-4" };
    expect(await prisma.$transaction((tx) => claimBotSourceReview(tx, failedOnly))).toBeNull();
    expect(
      await pool.query(`SELECT "analyzedAt" FROM bot_sources WHERE id = 'f1'`).then((r) => r.rows),
    ).toEqual([{ analyzedAt: null }]);
  });
});
