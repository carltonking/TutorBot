import { readFileSync } from "node:fs";
import { PrismaPg } from "@prisma/adapter-pg";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PrismaClient } from "../database/client.js";
import {
  claimBotConceptProbe,
  getBotConcept,
  lastTaughtBotConcept,
  markBotConceptTaught,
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
    const migration = readFileSync(
      new URL("../../prisma/migrations/20270108120000_bot_concepts/migration.sql", import.meta.url),
      "utf8",
    );
    const statements = migration.match(/(CREATE (UNIQUE )?(TABLE|INDEX) [^;]*;)/g) ?? [];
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

  it("records a concept as taught and finds the latest one", async () => {
    expect((await getBotConcept(prisma, scope, "limits"))?.taughtAt).toBeNull();
    await markBotConceptTaught(prisma, scope, limits, { runId: "run-1", textStart: 120 });
    await markBotConceptTaught(
      prisma,
      scope,
      { key: "derivatives", label: "Derivatives" },
      { runId: "run-2", textStart: 0 },
    );
    expect((await getBotConcept(prisma, scope, "limits"))?.taughtRunId).toBe("run-1");
    expect((await lastTaughtBotConcept(prisma, scope))?.key).toBe("derivatives");
    expect(await lastTaughtBotConcept(prisma, { spaceId: "space-2", botId: "bot-2" })).toBeNull();
  });
});
