import { readFileSync } from "node:fs";
import { PrismaPg } from "@prisma/adapter-pg";
import { QUIZ_EXPLAIN_FIRST_ACTION_ID } from "@rakazo/contracts";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PrismaClient } from "../database/client.js";
import {
  claimBotConceptProbe,
  getBotConcept,
  listBotConceptProgress,
  markBotConceptTaught,
  recordBotConceptAnswer,
} from "./bot-concepts.js";
import {
  askBotQuizQuestion,
  latestBotQuizQuestion,
  settleQuizAnswerInTransaction,
} from "./bot-quiz-questions.js";

// Temporary tables built from the migrations' own statements shadow the product tables.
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
      ...(migration("20270114120000_bot_concept_reviews").match(
        /(ALTER TABLE "bot_concepts" ADD COLUMN [^;]*;|CREATE (TABLE|INDEX) [^;]*;)/g,
      ) ?? []),
    ];
    pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 1 });
    prisma = new PrismaClient({ adapter: new PrismaPg(pool, { schema: "pg_temp" }) });
    await pool.query(
      statements
        .join("\n")
        .replace('CREATE TABLE "bot_concepts"', 'CREATE TEMP TABLE "bot_concepts"')
        .replace('CREATE TABLE "bot_quiz_questions"', 'CREATE TEMP TABLE "bot_quiz_questions"'),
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

  it("records an answer and schedules the concept's review", async () => {
    const now = new Date("2030-03-01T15:00:00Z");
    const recorded = await recordBotConceptAnswer(
      prisma,
      scope,
      limits,
      { result: "wrong", misconception: "confuses limit with value" },
      now,
    );
    expect(recorded).toMatchObject({ level: 0, answerCount: 1, dueAt: now });
    const listed = await listBotConceptProgress(prisma, scope);
    expect(listed.find((concept) => concept.label === "Limits")?.misconception).toBe(
      "confuses limit with value",
    );
  });

  describe("answering a quiz card", () => {
    const now = new Date("2030-04-01T12:00:00Z");
    const ask = (runId: string, concept: { key: string; label: string }, choices = true) =>
      askBotQuizQuestion(prisma, scope, {
        runId,
        concept,
        question: `Question ${runId}`,
        ...(choices ? { correctOption: "Four", explanation: "Two plus two." } : {}),
      });
    const settle = (runId: string, choice?: { id: string; label: string }) =>
      prisma.$transaction((tx) =>
        settleQuizAnswerInTransaction(tx, {
          scope,
          runId,
          askText: `Question ${runId}`,
          ...(choice ? { choice } : {}),
          now,
        }),
      );
    const latestState = async () =>
      (await latestBotQuizQuestion(prisma, scope, new Date(0)))?.state;

    it("judges a right pick against the key and schedules the next review", async () => {
      await ask("run-right", { key: "sums", label: "Sums" });
      const outcome = await settle("run-right", { id: "choice-2", label: "Four" });
      expect(outcome?.verdict).toEqual({
        correct: true,
        answer: "Four",
        explanation: "Two plus two.",
      });
      const concept = await getBotConcept(prisma, scope, "sums");
      expect(concept).toMatchObject({ level: 1, answerCount: 1, correctCount: 1 });
      expect(concept?.dueAt?.getTime()).toBe(now.getTime() + 86_400_000);
      expect(await latestState()).toBe("judged");
    });

    it("judges a wrong pick and makes the concept due now", async () => {
      await ask("run-wrong", { key: "products", label: "Products" });
      const outcome = await settle("run-wrong", { id: "choice-1", label: "Two" });
      expect(outcome?.verdict).toMatchObject({ correct: false, answer: "Four" });
      expect(await getBotConcept(prisma, scope, "products")).toMatchObject({
        level: 0,
        correctCount: 0,
        dueAt: now,
      });
    });

    it("owes an explanation and unmarks the concept when asked to explain first", async () => {
      await markBotConceptTaught(prisma, scope, limits, "run-1");
      await ask("run-explain", limits);
      const outcome = await settle("run-explain", {
        id: QUIZ_EXPLAIN_FIRST_ACTION_ID,
        label: "Explain this first",
      });
      expect(outcome?.verdict).toBeUndefined();
      expect((await getBotConcept(prisma, scope, "limits"))?.taughtAt).toBeNull();
      expect(await latestState()).toBe("explain");
    });

    it("leaves a typed answer for the tutor to judge", async () => {
      await ask("run-written", { key: "proofs", label: "Proofs" }, false);
      expect(await settle("run-written")).toEqual({});
      expect(await latestState()).toBe("answered");
      expect(await getBotConcept(prisma, scope, "proofs")).toBeNull();
    });

    it("ignores a card that is not the run's open question", async () => {
      await ask("run-other", { key: "sums", label: "Sums" });
      const outcome = await prisma.$transaction((tx) =>
        settleQuizAnswerInTransaction(tx, {
          scope,
          runId: "run-other",
          askText: "A setup question",
          choice: { id: "choice-1", label: "Two" },
        }),
      );
      expect(outcome).toBeUndefined();
      expect(await latestState()).toBe("asked");
    });
  });
});
