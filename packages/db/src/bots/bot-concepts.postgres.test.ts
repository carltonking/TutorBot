import { readFileSync } from "node:fs";
import { PrismaPg } from "@prisma/adapter-pg";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PrismaClient } from "../database/client.js";
import {
  claimBotConceptProbe,
  getBotConcept,
  listBotConceptProgress,
  markBotConceptTaught,
  openBotConceptQuestion,
  recordBotConceptAnswer,
  unrecordedBotConceptQuestion,
} from "./bot-concepts.js";

// A temporary table built from the migration's own statements shadows the product table.
const enabled = process.env.VERIFY_DATABASE && process.env.DATABASE_URL;
const postgres = enabled ? describe : describe.skip;
postgres("bot concepts (PostgreSQL)", () => {
  let pool: Pool;
  let prisma: PrismaClient;
  const scope = { spaceId: "space-1", botId: "bot-1" };
  const limits = { key: "limits", label: "Limits" };
  beforeAll(async () => {
    const migration = (name: string) =>
      readFileSync(
        new URL(`../../prisma/migrations/${name}/migration.sql`, import.meta.url),
        "utf8",
      );
    const statements = [
      ...(migration("20270108120000_bot_concepts").match(
        /(CREATE (UNIQUE )?(TABLE|INDEX) [^;]*;)/g,
      ) ?? []),
      ...(migration("20270114120000_bot_concept_reviews").match(/ALTER TABLE [^;]*;/g) ?? []),
    ];
    pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 1 });
    prisma = new PrismaClient({ adapter: new PrismaPg(pool, { schema: "pg_temp" }) });
    await pool.query(
      statements
        .join("\n")
        .replace('CREATE TABLE "bot_concepts"', 'CREATE TEMP TABLE "bot_concepts"'),
    );
  });
  afterAll(async () => {
    await prisma?.$disconnect();
    await pool?.end();
  });

  it("counts diagnostic probes up to the limit, even when calls race", async () => {
    const results = await Promise.all(
      Array.from({ length: 5 }, () => claimBotConceptProbe(prisma, scope, limits, 3)),
    );
    expect(results.filter(Boolean)).toHaveLength(3);
    expect((await getBotConcept(prisma, scope, "limits"))?.probeCount).toBe(3);
  });

  it("records a concept as taught by a run", async () => {
    expect((await getBotConcept(prisma, scope, "limits"))?.taughtAt).toBeNull();
    await markBotConceptTaught(prisma, scope, limits, "run-1");
    expect((await getBotConcept(prisma, scope, "limits"))?.taughtRunId).toBe("run-1");
  });

  it("keeps a question open until any answer is recorded, then schedules its review", async () => {
    const since = new Date(Date.now() - 60_000);
    const derivatives = { key: "derivatives", label: "Derivatives" };
    await openBotConceptQuestion(prisma, scope, derivatives);
    expect((await unrecordedBotConceptQuestion(prisma, scope, since))?.label).toBe("Derivatives");
    expect(
      await unrecordedBotConceptQuestion(prisma, { ...scope, botId: "bot-2" }, since),
    ).toBeNull();
    // A result recorded under another concept still closes it: the tutor judged the answer.
    const now = new Date("2030-03-01T15:00:00Z");
    const recorded = await recordBotConceptAnswer(
      prisma,
      scope,
      limits,
      { result: "wrong", misconception: "confuses limit with value" },
      now,
    );
    expect(recorded).toMatchObject({ level: 0, answerCount: 1, dueAt: now });
    expect(await unrecordedBotConceptQuestion(prisma, scope, since)).toBeNull();
    const listed = await listBotConceptProgress(prisma, scope);
    expect(listed.find((concept) => concept.label === "Limits")?.misconception).toBe(
      "confuses limit with value",
    );
  });
});
