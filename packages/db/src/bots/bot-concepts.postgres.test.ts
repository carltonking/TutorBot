import type { MessageBlock } from "@rakazo/contracts";
import { QUIZ_EXPLAIN_FIRST_ACTION_ID } from "@rakazo/contracts";
import { COURSE_TUTOR_INSTRUCTIONS, openQuestionSince } from "@rakazo/core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PrismaClient } from "../database/client.js";
import { createDb, createPool } from "../database/client.js";
import { RUNTIME_ROLE } from "../database/database-access.js";
import { asSystem } from "../database/row-security.js";
import { storedMessageBlocks } from "../threads/message-blocks.js";
import {
  claimBotConceptProbe,
  getBotConcept,
  listBotConceptProgress,
  markBotConceptTaught,
  recordBotConceptAnswer,
} from "./bot-concepts.js";
import {
  owedBotExplanation,
  requestTutorExplanationInTransaction,
} from "./bot-explanation-requests.js";
import {
  askBotQuizQuestion,
  correctQuizVerdict,
  countBotDiagnosticsSince,
  latestBotQuizQuestion,
  learnerWroteSince,
  recordQuizResult,
  settleQuizAnswerInTransaction,
} from "./bot-quiz-questions.js";

const databaseUrl = process.env.DATABASE_URL;
const describePostgres = process.env.VERIFY_DATABASE && databaseUrl ? describe : describe.skip;

describePostgres("course tutor teaching records (PostgreSQL)", () => {
  const suffix = `${process.pid}-${Date.now()}`;
  const organizationId = `teach-org-${suffix}`;
  const spaceId = `teach-space-${suffix}`;
  const userId = `teach-user-${suffix}`;
  const now = new Date("2030-04-01T12:00:00Z");
  let prisma: PrismaClient;
  let pool: ReturnType<typeof createDb>["pool"];
  let close: () => Promise<void>;
  let made = 0;

  beforeAll(async () => {
    const db = createDb(databaseUrl!);
    prisma = asSystem(db.prisma);
    pool = db.pool;
    close = async () => {
      await prisma.organization.deleteMany({ where: { id: organizationId } });
      await prisma.user.deleteMany({ where: { id: userId } });
      await db.prisma.$disconnect();
      await db.pool.end();
    };
    await prisma.organization.create({
      data: { id: organizationId, name: "School", slug: organizationId, createdAt: new Date() },
    });
    await prisma.space.create({ data: { id: spaceId, organizationId, name: "Classes" } });
    await prisma.user.create({
      data: { id: userId, name: "Learner", email: `${userId}@example.test`, emailVerified: true },
    });
  });

  afterAll(async () => close?.());

  /** A fresh tutor with its chat, so each case starts with no concepts or questions. */
  async function tutor(instructions = COURSE_TUTOR_INSTRUCTIONS) {
    const id = `teach-bot-${suffix}-${++made}`;
    await prisma.bot.create({
      data: { id, spaceId, userId, name: "Tutor", color: "#000000", instructions },
    });
    const thread = await prisma.thread.create({
      data: { id: `teach-thread-${suffix}-${made}`, spaceId, userId, botId: id },
    });
    let seq = 0;
    const post = (role: "bot" | "user", blocks: MessageBlock[], createdAt = now, runId?: string) =>
      prisma.message.create({
        data: {
          threadId: thread.id,
          seq: ++seq,
          role,
          blocks,
          botId: role === "bot" ? id : null,
          runId: runId ?? null,
          createdAt,
        },
      });
    return {
      scope: { spaceId, botId: id, userId },
      threadId: thread.id,
      chat: { id: thread.id, lesson: false },
      explanationChat: { botId: id, threadId: thread.id },
      post,
    };
  }

  const card = (question: string, options: string[] = []): MessageBlock => ({
    kind: "ask",
    text: question,
    actions: [
      ...options.map((label, index) => ({ id: `choice-${index + 1}`, label })),
      { id: QUIZ_EXPLAIN_FIRST_ACTION_ID, label: "Explain this first" },
    ],
  });

  async function askedCard(
    t: Awaited<ReturnType<typeof tutor>>,
    question: string,
    key?: { correctOption: string; explanation: string },
  ) {
    await askBotQuizQuestion(prisma, t.scope, {
      runId: `run-${question}`,
      threadId: t.threadId,
      userId,
      purpose: "practice",
      concept: { key: "sums", label: "Sums" },
      question,
      ...(key ?? {}),
    });
    return t.post("bot", [card(question, key ? ["Two", "Four"] : [])], now, `run-${question}`);
  }

  const settle = (
    t: Awaited<ReturnType<typeof tutor>>,
    messageId: string,
    question: string,
    choice?: { id: string; label: string },
  ) =>
    prisma.$transaction((tx) =>
      settleQuizAnswerInTransaction(tx, {
        scope: t.scope,
        runId: `run-${question}`,
        userId,
        threadId: t.threadId,
        messageId,
        askText: question,
        ...(choice ? { choice } : {}),
        now,
      }),
    );

  const verdictOn = async (messageId: string) => {
    const message = await prisma.message.findUniqueOrThrow({ where: { id: messageId } });
    const block = storedMessageBlocks(message).find((entry) => entry.kind === "ask");
    return block?.kind === "ask" ? block.quizVerdict : undefined;
  };

  it("lets the previous release's question insert pass the learner's policy and stay theirs", async () => {
    const t = await tutor();
    const id = `teach-old-question-${suffix}`;
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await client.query(`SET LOCAL ROLE ${RUNTIME_ROLE}`);
      await client.query(
        "SELECT set_config('app.space_id', $1, true), set_config('app.user_id', $2, true)",
        [spaceId, userId],
      );
      // What the previous release sends: no userId, and the row read back with RETURNING.
      const inserted = await client.query(
        `INSERT INTO "bot_quiz_questions" ("id", "spaceId", "botId", "runId", "conceptKey", "conceptLabel", "question", "correctOption", "explanation", "state", "createdAt")
         VALUES ($1, $2, $3, 'run-old', 'sums', 'Sums', 'What is 2 + 2?', 'Four', 'Two twos.', 'asked', now())
         RETURNING "id", "userId"`,
        [id, spaceId, t.scope.botId],
      );
      expect(inserted.rows).toEqual([{ id, userId }]);
      await client.query("SELECT set_config('app.user_id', 'someone-else', true)");
      const seen = await client.query(`SELECT 1 FROM "bot_quiz_questions" WHERE "id" = $1`, [id]);
      expect(seen.rowCount).toBe(0);
    } finally {
      await client.query("ROLLBACK");
      client.release();
    }
  });

  it("keeps each learner's progress on a shared tutor apart", async () => {
    const t = await tutor();
    const other = `teach-other-${suffix}`;
    await prisma.user.create({
      data: { id: other, name: "Other", email: `${other}@example.test`, emailVerified: true },
    });
    try {
      const concept = { key: "sums", label: "Sums" };
      await markBotConceptTaught(prisma, t.scope, concept, "run-a");
      await recordBotConceptAnswer(prisma, { ...t.scope, userId: other }, concept, {
        result: "wrong",
      });
      expect((await getBotConcept(prisma, t.scope, "sums"))?.answerCount).toBe(0);
      expect(
        (await getBotConcept(prisma, { ...t.scope, userId: other }, "sums"))?.taughtAt,
      ).toBeNull();
      expect(await listBotConceptProgress(prisma, t.scope)).toHaveLength(1);
    } finally {
      // Two learners on one key would stop the old (bot, key) index from being rebuilt below.
      await prisma.botConcept.deleteMany({ where: { botId: t.scope.botId } });
      await prisma.user.deleteMany({ where: { id: other } });
    }
  });

  it("lets the previous release's concept upsert on the bot and key pass the learner's policy", async () => {
    const t = await tutor();
    // Only the tables' owner may rebuild the index; the app's own login cannot.
    const owner = createPool(process.env.DATABASE_MIGRATION_URL ?? databaseUrl!);
    const client = await owner.connect();
    try {
      await client.query("BEGIN");
      // The deferred migration drops this index a deploy later; until then it is there.
      await client.query(
        `CREATE UNIQUE INDEX IF NOT EXISTS "bot_concepts_botId_key_key" ON "bot_concepts"("botId", "key")`,
      );
      await client.query(`SET LOCAL ROLE ${RUNTIME_ROLE}`);
      await client.query(
        "SELECT set_config('app.space_id', $1, true), set_config('app.user_id', $2, true)",
        [spaceId, userId],
      );
      // What the previous release sends: no userId, conflicting on the bot and key.
      const upsert = `INSERT INTO "bot_concepts" ("id", "spaceId", "botId", "key", "label", "updatedAt")
         VALUES ($1, $2, $3, 'sums', 'Sums', now())
         ON CONFLICT ("botId", "key") DO UPDATE SET "label" = 'Sums again'
         RETURNING "userId", "label"`;
      const first = await client.query(upsert, [
        `teach-old-concept-${suffix}`,
        spaceId,
        t.scope.botId,
      ]);
      expect(first.rows).toEqual([{ userId, label: "Sums" }]);
      const second = await client.query(upsert, [
        `teach-old-concept-2-${suffix}`,
        spaceId,
        t.scope.botId,
      ]);
      expect(second.rows).toEqual([{ userId, label: "Sums again" }]);
    } finally {
      await client.query("ROLLBACK");
      client.release();
      await owner.end();
    }
  });

  it("counts diagnostic probes up to the limit, even when calls race", async () => {
    const { scope } = await tutor();
    const limits = { key: "limits", label: "Limits" };
    const results = await Promise.all(
      Array.from({ length: 5 }, () => claimBotConceptProbe(prisma, scope, limits, 3)),
    );
    expect(results.filter(Boolean)).toHaveLength(3);
    expect((await getBotConcept(prisma, scope, "limits"))?.probeCount).toBe(3);
  });

  it("records an answer, keeping its misconception and the state before it", async () => {
    const { scope } = await tutor();
    const limits = { key: "limits", label: "Limits" };
    await markBotConceptTaught(prisma, scope, limits, "run-1");
    const recorded = await recordBotConceptAnswer(
      prisma,
      scope,
      limits,
      { result: "wrong", misconception: "confuses limit with value" },
      now,
    );
    expect(recorded.concept).toMatchObject({ level: 0, answerCount: 1, dueAt: now });
    expect(recorded.before.answerCount).toBe(0);
    const listed = await listBotConceptProgress(prisma, scope);
    expect(listed[0]?.misconception).toBe("confuses limit with value");
  });

  it("judges a picked option against the key and keeps the result for a correction", async () => {
    const t = await tutor();
    const message = await askedCard(t, "2 + 2?", { correctOption: "Four", explanation: "Sum." });
    const outcome = await settle(t, message.id, "2 + 2?", { id: "choice-1", label: "Two" });
    expect(outcome?.verdict).toEqual({ correct: false, answer: "Four", explanation: "Sum." });
    expect(await latestBotQuizQuestion(prisma, t.scope, t.chat, new Date(0))).toMatchObject({
      state: "judged",
      result: "wrong",
      askMessageId: message.id,
    });
  });

  it("shows the tutor's verdict on the card of a written answer", async () => {
    const t = await tutor();
    const message = await askedCard(t, "Why is 2 + 2 four?");
    expect(await settle(t, message.id, "Why is 2 + 2 four?")).toEqual({});
    const question = await latestBotQuizQuestion(prisma, t.scope, t.chat, new Date(0));
    expect(question?.state).toBe("answered");
    await recordQuizResult(prisma, question!, {
      userId,
      result: "wrong",
      feedback: "Not quite: count on from two.",
      timeZone: "UTC",
      now,
    });
    expect(await verdictOn(message.id)).toEqual({
      correct: false,
      answer: "",
      explanation: "Not quite: count on from two.",
    });
    expect(await getBotConcept(prisma, t.scope, "sums")).toMatchObject({ level: 0 });
  });

  it("shows the answer the verdict judged on a card whose own answer was a remark", async () => {
    const t = await tutor();
    const asked = "What is 3 + 3?";
    const remark = await t.post("user", [{ kind: "text", text: "Wait, is this about sums?" }]);
    await askBotQuizQuestion(prisma, t.scope, {
      runId: `run-${asked}`,
      threadId: t.threadId,
      userId,
      purpose: "practice",
      concept: { key: "sums", label: "Sums" },
      question: asked,
    });
    const message = await t.post(
      "bot",
      [
        {
          kind: "ask",
          text: asked,
          actions: [{ id: QUIZ_EXPLAIN_FIRST_ACTION_ID, label: "Explain this first" }],
          status: "answered",
          answer: "Wait, is this about sums?",
          answerMessageId: remark.id,
        },
      ],
      now,
      `run-${asked}`,
    );
    await settle(t, message.id, asked);
    const question = await latestBotQuizQuestion(prisma, t.scope, t.chat, new Date(0));
    await recordQuizResult(prisma, question!, {
      userId,
      result: "correct",
      feedback: "Right: three and three more make six.",
      answer: "6",
      timeZone: "UTC",
      now,
    });
    const stored = await prisma.message.findUniqueOrThrow({ where: { id: message.id } });
    expect(storedMessageBlocks(stored)[0]).toMatchObject({
      answer: "6",
      quizVerdict: { correct: true },
    });
  });

  it("puts the verdict on a card still waiting when the answer came in chat", async () => {
    const t = await tutor();
    const message = await askedCard(t, "What is 3 + 3?");
    const question = await latestBotQuizQuestion(prisma, t.scope, t.chat, new Date(0));
    await recordQuizResult(prisma, question!, {
      userId,
      result: "correct",
      feedback: "Right: six.",
      timeZone: "UTC",
      now,
    });
    expect((await verdictOn(message.id))?.correct).toBe(true);
    expect(await latestBotQuizQuestion(prisma, t.scope, t.chat, new Date(0))).toMatchObject({
      state: "answered",
      result: "correct",
    });
  });

  it("corrects a wrong answer key, recording the answer as right and showing the correction", async () => {
    const t = await tutor();
    const message = await askedCard(t, "4 + 0?", { correctOption: "Two", explanation: "Oops." });
    await settle(t, message.id, "4 + 0?", { id: "choice-2", label: "Four" });
    const judged = await latestBotQuizQuestion(prisma, t.scope, t.chat, new Date(0));
    const corrected = await correctQuizVerdict(prisma, judged!, {
      userId,
      result: "correct",
      feedback: "You were right: 4 + 0 is four.",
      timeZone: "UTC",
    });
    expect(corrected).toMatchObject({ concept: { level: 1, correctCount: 1, answerCount: 1 } });
    expect(await verdictOn(message.id)).toMatchObject({ correct: true, corrected: true });
  });

  it("refuses a correction once a later answer on the concept is recorded", async () => {
    const t = await tutor();
    const message = await askedCard(t, "5 + 0?", { correctOption: "Five", explanation: "Zero." });
    await settle(t, message.id, "5 + 0?", { id: "choice-1", label: "Two" });
    const judged = await latestBotQuizQuestion(prisma, t.scope, t.chat, new Date(0));
    await recordBotConceptAnswer(
      prisma,
      t.scope,
      { key: "sums", label: "Sums" },
      { result: "correct" },
    );
    expect(
      await correctQuizVerdict(prisma, judged!, {
        userId,
        result: "correct",
        feedback: "x",
        timeZone: "UTC",
      }),
    ).toEqual({ refused: "later_answer" });
  });

  it("owes an explanation asked for on a card until the tutor replied and the learner wrote back", async () => {
    const t = await tutor();
    await markBotConceptTaught(prisma, t.scope, { key: "sums", label: "Sums" }, "run-0");
    const message = await askedCard(t, "Carry the one?");
    const outcome = await settle(t, message.id, "Carry the one?", {
      id: QUIZ_EXPLAIN_FIRST_ACTION_ID,
      label: "Explain this first",
    });
    expect(outcome?.verdict).toBeUndefined();
    expect((await getBotConcept(prisma, t.scope, "sums"))?.taughtAt).toBeNull();
    const since = openQuestionSince(now);
    expect(await owedBotExplanation(prisma, t.explanationChat, since)).toEqual({ about: "Sums" });
    const later = (minutes: number) => new Date(now.getTime() + minutes * 60_000);
    await t.post("bot", [{ kind: "text", text: "Carrying means..." }], later(1));
    expect(await owedBotExplanation(prisma, t.explanationChat, since)).toBeDefined();
    await t.post("user", [{ kind: "text", text: "Got it" }], later(2));
    expect(await owedBotExplanation(prisma, t.explanationChat, since)).toBeUndefined();
  });

  it("owes an explanation when the typed answer says they do not know what it means", async () => {
    const t = await tutor();
    const message = await askedCard(t, "Is a tax like a toll road?");
    const outcome = await prisma.$transaction((tx) =>
      settleQuizAnswerInTransaction(tx, {
        scope: t.scope,
        runId: "run-Is a tax like a toll road?",
        userId,
        threadId: t.threadId,
        messageId: message.id,
        askText: "Is a tax like a toll road?",
        answer: "im not familiar with that analogy",
        now,
      }),
    );
    expect(outcome?.verdict).toBeUndefined();
    expect((await latestBotQuizQuestion(prisma, t.scope, t.chat, new Date(0)))?.state).toBe(
      "explain",
    );
    expect(await owedBotExplanation(prisma, t.explanationChat, openQuestionSince(now))).toEqual({
      about: "Sums",
    });
  });

  it("sees the learner write in the chat after a question, so it is not skipped", async () => {
    const t = await tutor();
    await askedCard(t, "What is 5 + 5?");
    const asked = await latestBotQuizQuestion(prisma, t.scope, t.chat, new Date(0));
    expect(await learnerWroteSince(prisma, t.threadId, asked!.createdAt)).toBe(false);
    await t.post("user", [{ kind: "text", text: "ten" }], new Date());
    expect(await learnerWroteSince(prisma, t.threadId, asked!.createdAt)).toBe(true);
  });

  it("says an answer right only with help is right with help", async () => {
    const t = await tutor();
    const message = await askedCard(t, "What is 3 + 3?");
    await settle(t, message.id, "What is 3 + 3?");
    const question = await latestBotQuizQuestion(prisma, t.scope, t.chat, new Date(0));
    await recordQuizResult(prisma, question!, {
      userId,
      result: "helped",
      feedback: "Yes, six, once we counted on together.",
      timeZone: "UTC",
      now,
    });
    expect(await verdictOn(message.id)).toMatchObject({ correct: true, helped: true });
  });

  it("holds an explanation only for a course tutor's chat", async () => {
    const t = await tutor("You help with email.");
    const request = { spaceId, userId, botId: t.scope.botId, threadId: t.threadId };
    expect(
      await prisma.$transaction((tx) => requestTutorExplanationInTransaction(tx, request)),
    ).toBe(false);
  });

  it("counts the diagnostics asked since a time", async () => {
    const t = await tutor();
    for (const question of ["a?", "b?"]) {
      await askBotQuizQuestion(prisma, t.scope, {
        runId: "run-probe",
        threadId: t.threadId,
        userId,
        purpose: "diagnostic",
        concept: { key: "sums", label: "Sums" },
        question,
      });
    }
    expect(await countBotDiagnosticsSince(prisma, t.scope, t.chat, new Date(0))).toBe(2);
    expect(
      await countBotDiagnosticsSince(prisma, t.scope, t.chat, new Date(Date.now() + 60_000)),
    ).toBe(0);
  });
});
