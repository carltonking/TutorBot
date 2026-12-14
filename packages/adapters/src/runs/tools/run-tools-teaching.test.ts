import type { MessageBlock } from "@rakazo/contracts";
import {
  CARD_FEEDBACK_NOTE,
  COURSE_TUTOR_INSTRUCTIONS,
  heldQuizUnseen,
  MIN_TEACHING_LENGTH,
} from "@rakazo/core";
import type { PrismaClient } from "@rakazo/db";
import { askBotQuizQuestion, asSystem, createDb, markBotConceptTaught } from "@rakazo/db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { automated } from "../../messaging/automated-messages.prompt.js";
import { teachingTools as teachingToolDefinitions } from "../../tools/builtin-teaching.tool-definition.js";
import type { RunContext } from "../assembly/run-context.js";
import { askUserRefusalFor, heldQuizFollowUp, teachingTools } from "./run-tools-teaching.js";

const databaseUrl = process.env.DATABASE_URL;
const postgres = process.env.VERIFY_DATABASE && databaseUrl ? describe : describe.skip;

const CONCEPT = { key: "chain-rule", label: "Chain rule" };
const HOUR = 3_600_000;

postgres("a course tutor's teaching tools (PostgreSQL)", () => {
  const suffix = `${process.pid}-${Date.now()}`;
  const organizationId = `teach-tools-org-${suffix}`;
  const spaceId = `teach-tools-space-${suffix}`;
  const userId = `teach-tools-user-${suffix}`;
  let prisma: PrismaClient;
  let close: () => Promise<void>;
  let made = 0;

  beforeAll(async () => {
    const db = createDb(databaseUrl!);
    prisma = asSystem(db.prisma);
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

  /** A fresh tutor whose chain rule lesson is taught, in its own chat. */
  async function tutor() {
    const botId = `teach-tools-bot-${suffix}-${++made}`;
    const runId = `teach-tools-run-${suffix}-${made}`;
    await prisma.bot.create({
      data: {
        id: botId,
        spaceId,
        userId,
        name: "Tutor",
        color: "#000000",
        instructions: COURSE_TUTOR_INSTRUCTIONS,
      },
    });
    const thread = await prisma.thread.create({
      data: { id: `teach-tools-thread-${suffix}-${made}`, spaceId, userId, botId },
    });
    const lesson = await prisma.thread.create({
      data: { id: `teach-tools-lesson-${suffix}-${made}`, spaceId, userId, helperBotId: botId },
    });
    const scope = { spaceId, botId, userId };
    await markBotConceptTaught(prisma, scope, CONCEPT, runId);
    let seq = 0;
    const post = (role: "bot" | "user", text: string, createdAt: Date) =>
      prisma.message.create({
        data: {
          threadId: thread.id,
          seq: ++seq,
          role,
          blocks: [{ kind: "text", text }] satisfies MessageBlock[],
          botId: role === "bot" ? botId : null,
          createdAt,
        },
      });
    /** The tutor asked about the chain rule, and the learner answered at `answeredAt`. */
    const answered = async (
      state: "judged" | "answered",
      answeredAt: Date,
      card?: { askMessageId: string },
    ) => {
      const question = await askBotQuizQuestion(prisma, scope, {
        runId,
        userId,
        threadId: thread.id,
        purpose: "practice",
        concept: CONCEPT,
        question: "Differentiate (2x + 1)^3.",
      });
      await prisma.botQuizQuestion.update({
        where: { id: question.id },
        data: {
          state,
          answeredAt,
          ...(state === "judged" ? { result: "wrong" } : {}),
          ...(card ?? {}),
        },
      });
    };
    /**
     * One attempt of the tutor's run, with the words it has written to the learner so far, in
     * its course chat or its lesson.
     */
    const attempt = (writtenChars = 0, chat: "course" | "lesson" = "course") => {
      const ctx = {
        deps: { prisma, events: { notify: async () => {} } },
        bot: { id: botId, spaceId, instructions: COURSE_TUTOR_INSTRUCTIONS },
        run: { userId, threadId: chat === "lesson" ? lesson.id : thread.id },
        runId,
        source: chat === "lesson" ? { lessonThread: true } : {},
        tools: { offered: teachingToolDefinitions },
        state: { reply: { writtenChars } },
      } as unknown as RunContext;
      const call = (name: string, args: Record<string, unknown>) =>
        teachingTools[name]!(ctx, {
          name,
          args,
          executionId: `call-${name}`,
          finish: async (result: unknown) => result,
        } as never) as Promise<{ ok?: boolean; error?: string; held?: string }>;
      return { ctx, call };
    };
    /** A question the tutor asked in a chat that is still waiting for its answer. */
    const asked = (threadId: string | null) =>
      prisma.botQuizQuestion.create({
        data: {
          spaceId,
          botId,
          userId,
          runId: "earlier-run",
          threadId,
          purpose: "practice",
          conceptKey: CONCEPT.key,
          conceptLabel: CONCEPT.label,
          question: "Differentiate (2x + 1)^3.",
        },
      });
    return { scope, threadId: thread.id, lessonId: lesson.id, post, answered, attempt, asked };
  }

  const practice = {
    concept: CONCEPT.label,
    purpose: "practice",
    question: "Differentiate (5x - 3)^2.",
  };

  describe("quiz after an answer", () => {
    it("shows the next card once the tutor wrote to the learner, even with steps in between", async () => {
      const t = await tutor();
      await t.answered("answered", new Date());
      // The verdict's words were posted ahead of the steps that followed, so no reply text is left.
      const { call } = t.attempt(120);
      await expect(
        call("record_answer", {
          concept: CONCEPT.label,
          result: "wrong",
          feedback: "The inner derivative, 2, is missing.",
        }),
      ).resolves.toMatchObject({ ok: true });
      await expect(call("quiz", practice)).resolves.toEqual({ ok: true });
    });

    it("holds the next card while the learner has heard nothing about their answer", async () => {
      const t = await tutor();
      await t.answered("judged", new Date());
      const { call } = t.attempt();
      const held = await call("quiz", practice);
      expect(held.held).toContain(CONCEPT.label);
    });

    it("asks for words after a written card answer too, and tells the tutor what to write", async () => {
      const t = await tutor();
      const now = Date.now();
      const card = await t.post("bot", "Differentiate (2x + 1)^3.", new Date(now - 2_000));
      await t.answered("answered", new Date(now - 1_000), { askMessageId: card.id });
      const { call } = t.attempt();
      const recorded = await call("record_answer", {
        concept: CONCEPT.label,
        result: "wrong",
        feedback: "The inner derivative, 2, is missing.",
      });
      expect(recorded).toMatchObject({ ok: true, note: CARD_FEEDBACK_NOTE });
      // A hold is a normal result, never an error the tutor could pass on as a broken card.
      const held = await call("quiz", practice);
      expect(held).toEqual({ ok: false, held: expect.stringContaining(CONCEPT.label) });
    });

    it("lets a later turn quiz at once when the tutor already replied to the answer", async () => {
      const t = await tutor();
      const now = Date.now();
      await t.answered("judged", new Date(now - 2 * HOUR));
      await t.post(
        "bot",
        "Not quite: the inside changes too, so its derivative multiplies in.",
        new Date(now - HOUR),
      );
      await t.post("user", "Ready for another one.", new Date(now - 1_000));
      await expect(t.attempt().call("quiz", practice)).resolves.toEqual({ ok: true });
    });
  });

  describe("a held card the learner has not seen when the turn ends", () => {
    it("continues the turn once so the card held for the tutor's words is shown", async () => {
      const t = await tutor();
      await t.answered("judged", new Date());
      const { ctx, call } = t.attempt();
      await call("quiz", practice);
      expect(heldQuizFollowUp(ctx)).toBe(automated(heldQuizUnseen(CONCEPT.label, "words")));
      expect(heldQuizFollowUp(ctx)).toBeUndefined();
    });

    it("continues the turn to teach the concept a practice card was held for", async () => {
      const t = await tutor();
      const { ctx, call } = t.attempt();
      await call("quiz", { ...practice, concept: "Limits" });
      expect(heldQuizFollowUp(ctx)).toBe(automated(heldQuizUnseen("Limits", "teaching")));
    });

    it("ends the turn as usual once a card was shown after the hold", async () => {
      const t = await tutor();
      await t.answered("judged", new Date());
      const { ctx, call } = t.attempt();
      await call("quiz", practice);
      ctx.state.reply.writtenChars = 120;
      await expect(call("quiz", practice)).resolves.toEqual({ ok: true });
      expect(heldQuizFollowUp(ctx)).toBeUndefined();
    });

    it("ends the turn as usual when the hold waits on an explanation", async () => {
      const t = await tutor();
      const { ctx, call } = t.attempt(80);
      await call("explain_first", { about: "the chain rule" });
      await call("quiz", practice);
      expect(heldQuizFollowUp(ctx)).toBeUndefined();
    });
  });

  describe("record_answer on an open card", () => {
    it("will not skip a question the learner wrote after", async () => {
      const t = await tutor();
      await askBotQuizQuestion(prisma, t.scope, {
        runId: "earlier-run",
        userId,
        threadId: t.threadId,
        purpose: "practice",
        concept: CONCEPT,
        question: "Differentiate (2x + 1)^3.",
      });
      await t.post("user", "Is it 3(2x + 1)^2?", new Date(Date.now() + 1_000));
      const refused = await t
        .attempt(80)
        .call("record_answer", { concept: CONCEPT.label, result: "skipped" });
      expect(refused.error).toContain("cannot be skipped");
    });
  });

  describe("explain_first", () => {
    it("settles the open card as a request and holds the next quiz for the explanation", async () => {
      const t = await tutor();
      await askBotQuizQuestion(prisma, t.scope, {
        runId: "earlier-run",
        userId,
        threadId: t.threadId,
        purpose: "practice",
        concept: CONCEPT,
        question: "Differentiate (2x + 1)^3.",
      });
      const { call } = t.attempt(80);
      await expect(call("explain_first", { about: "the chain rule" })).resolves.toMatchObject({
        ok: true,
      });
      const held = await call("quiz", practice);
      expect(held.held).toContain("explain the chain rule");
    });
  });

  describe("ask_user for a course tutor", () => {
    it("is free before a lesson and refused during one", async () => {
      const t = await tutor();
      await expect(askUserRefusalFor(t.attempt().ctx)).resolves.toBeUndefined();
      await t.answered("judged", new Date());
      await expect(askUserRefusalFor(t.attempt().ctx)).resolves.toContain("quiz");
    });
  });

  describe("a lesson thread and the course chat", () => {
    it("lets the course chat ask while a question waits in a lesson", async () => {
      const t = await tutor();
      await t.asked(t.lessonId);
      expect((await t.attempt(0, "lesson").call("quiz", practice)).held).toContain(CONCEPT.label);
      await expect(askUserRefusalFor(t.attempt().ctx)).resolves.toBeUndefined();
      await expect(t.attempt().call("quiz", practice)).resolves.toEqual({ ok: true });
    });

    it("lets a lesson ask while a question waits in the course chat", async () => {
      const t = await tutor();
      await t.asked(t.threadId);
      expect((await t.attempt().call("quiz", practice)).held).toContain(CONCEPT.label);
      await expect(askUserRefusalFor(t.attempt(0, "lesson").ctx)).resolves.toBeUndefined();
      await expect(t.attempt(0, "lesson").call("quiz", practice)).resolves.toEqual({ ok: true });
    });

    it("holds only the course chat for a question from before chats were recorded", async () => {
      const t = await tutor();
      await t.asked(null);
      await expect(askUserRefusalFor(t.attempt().ctx)).resolves.toContain(CONCEPT.label);
      await expect(askUserRefusalFor(t.attempt(0, "lesson").ctx)).resolves.toBeUndefined();
    });
  });

  describe("mark_taught", () => {
    const limits = { concept: "Limits" };

    it("is refused when the tutor wrote no explanation this turn", async () => {
      const t = await tutor();
      const refused = await t.attempt(20).call("mark_taught", limits);
      expect(refused.error).toContain("Explain Limits");
    });

    it("needs a new explanation for each concept it marks", async () => {
      const t = await tutor();
      const { call } = t.attempt(MIN_TEACHING_LENGTH);
      await expect(call("mark_taught", limits)).resolves.toMatchObject({ ok: true });
      const refused = await call("mark_taught", { concept: "Derivatives" });
      expect(refused.error).toContain("Explain Derivatives");
    });
  });

  describe("an answer to a question asked in plain text", () => {
    const wrong = {
      concept: CONCEPT.label,
      result: "wrong",
      feedback: "The inner derivative, 2, is missing.",
    };

    it("tells the tutor no card shows its verdict, and holds the next card until it writes", async () => {
      const t = await tutor();
      const recorded = await t.attempt().call("record_answer", wrong);
      expect(recorded).toMatchObject({ ok: true, note: expect.stringContaining("No card") });
      // A resumed attempt still owes the words.
      const held = await t.attempt().call("quiz", practice);
      expect(held.held).toContain(CONCEPT.label);
    });

    it("keeps the verdict as an answered question, so a dispute can correct it", async () => {
      const t = await tutor();
      const { call } = t.attempt();
      await call("record_answer", wrong);
      await expect(
        call("correct_verdict", {
          concept: CONCEPT.label,
          result: "correct",
          feedback: "Your 6(2x + 1)^2 already has the inner 2.",
        }),
      ).resolves.toMatchObject({ ok: true });
    });

    it("leaves a card on another concept owed", async () => {
      const t = await tutor();
      await askBotQuizQuestion(prisma, t.scope, {
        runId: "earlier-run",
        userId,
        threadId: t.threadId,
        purpose: "practice",
        concept: { key: "limits", label: "Limits" },
        question: "What is the limit of 1/x as x grows?",
      });
      const { call } = t.attempt(200);
      await call("record_answer", wrong);
      const held = await call("quiz", practice);
      expect(held.held).toContain("Limits");
    });
  });
});
