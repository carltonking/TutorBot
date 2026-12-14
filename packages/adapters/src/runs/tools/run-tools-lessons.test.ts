import type { BackgroundJob } from "@rakazo/adapter-kit";
import { COURSE_TUTOR_INSTRUCTIONS } from "@rakazo/core";
import type { PrismaClient } from "@rakazo/db";
import { askBotQuizQuestion, asSystem, createDb, storedMessageBlocks } from "@rakazo/db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadCourseProgressContext } from "../../bots/course-progress-context.js";
import {
  courseChatLessonTools,
  lessonThreadTools,
} from "../../tools/builtin-lessons.tool-definition.js";
import type { RunContext } from "../assembly/run-context.js";
import { lessonTools } from "./run-tools-lessons.js";

const databaseUrl = process.env.DATABASE_URL;
const postgres = process.env.VERIFY_DATABASE && databaseUrl ? describe : describe.skip;

type Result = { ok?: boolean; error?: string; lessonId?: string; reused?: boolean };

postgres("a course tutor's lesson tools (PostgreSQL)", () => {
  const suffix = `${process.pid}-${Date.now()}`;
  const organizationId = `lesson-tools-org-${suffix}`;
  const spaceId = `lesson-tools-space-${suffix}`;
  const userId = `lesson-tools-user-${suffix}`;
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

  /** A fresh tutor with its course chat, and a turn of its own under way there. */
  async function tutor() {
    const n = ++made;
    const bot = await prisma.bot.create({
      data: {
        spaceId,
        userId,
        name: `Tutor ${n}`,
        color: "#000000",
        instructions: COURSE_TUTOR_INSTRUCTIONS,
      },
    });
    const chat = await prisma.thread.create({ data: { spaceId, userId, botId: bot.id } });
    const task = await prisma.task.create({
      data: { spaceId, userId, botId: bot.id, threadId: chat.id, prompt: "x", status: "running" },
    });
    const turn = (threadId: string) =>
      prisma.run.create({
        data: {
          spaceId,
          userId,
          botId: bot.id,
          threadId,
          taskId: task.id,
          status: "running",
          trigger: "user",
        },
      });
    const queued: BackgroundJob[] = [];
    const woken: BackgroundJob[] = [];
    const roster: unknown[] = [];
    /** One tool call from a turn in the course chat, or in a lesson. */
    const call = async (name: string, args: Record<string, unknown>, lessonId?: string) => {
      const run = await turn(lessonId ?? chat.id);
      const ctx = {
        deps: {
          prisma,
          events: {
            notify: async () => {},
            publishRosterChange: async (change: unknown) => void roster.push(change),
          },
          jobs: {
            enqueueIn: async (_tx: unknown, job: BackgroundJob) => void queued.push(job),
            enqueue: async (job: BackgroundJob) => void woken.push(job),
          },
        },
        bot: { id: bot.id, spaceId, instructions: COURSE_TUTOR_INSTRUCTIONS },
        run: { userId, threadId: run.threadId },
        runId: run.id,
        source: lessonId ? { lessonThread: true } : {},
        tools: { offered: lessonId ? lessonThreadTools : courseChatLessonTools },
        state: { reply: { writtenChars: 0 } },
      } as unknown as RunContext;
      return (await lessonTools[name]!(ctx, {
        name,
        args,
        executionId: `call-${name}`,
        finish: async (result: unknown) => result,
      } as never)) as Result;
    };
    const open = (title: string) =>
      call("open_lesson", {
        title,
        goal: "Use the chain rule",
        first_message: "Start at step one",
      });
    const posted = async (threadId: string) =>
      (await prisma.message.findMany({ where: { threadId }, orderBy: { seq: "asc" } })).map(
        storedMessageBlocks,
      );
    return { bot, chat, call, open, posted, queued, woken, roster };
  }

  it("opens a lesson that starts teaching at once, linked from the course chat", async () => {
    const t = await tutor();
    const opened = await t.open("Chain rule");

    expect(opened).toMatchObject({ ok: true, title: "Chain rule" });
    const lessonId = opened.lessonId!;
    expect(await t.posted(t.chat.id)).toEqual([
      [{ kind: "lesson", lessonId, title: "Chain rule" }],
    ]);
    const first = await prisma.run.findFirstOrThrow({
      where: { threadId: lessonId },
      include: { task: true },
    });
    expect(first).toMatchObject({ status: "queued", trigger: "user", userId });
    expect(first.task.prompt).toContain("Use the chain rule");
    expect(t.queued.map((job) => job.payload)).toEqual([{ runId: first.id }]);
    expect(t.woken.map((job) => job.payload)).toEqual([{ runId: first.id }]);
    expect(t.roster).toEqual([{ spaceIds: [spaceId] }]);
  });

  it("takes the learner back to an open lesson of the same title instead of a second one", async () => {
    const t = await tutor();
    const first = await t.open("Chain rule");
    const again = await t.open("chain  RULE!");

    expect(again).toMatchObject({ ok: true, reused: true, lessonId: first.lessonId });
    expect(await prisma.run.count({ where: { threadId: first.lessonId } })).toBe(1);
  });

  it("refuses a lesson past the course's limit", async () => {
    const t = await tutor();
    for (const unit of [1, 2, 3, 4, 5, 6]) expect((await t.open(`Unit ${unit}`)).ok).toBe(true);

    expect((await t.open("Unit 7")).error).toContain("6 open lessons");
  });

  it("keeps each chat's tools to that chat", async () => {
    const t = await tutor();
    const { lessonId } = await t.open("Chain rule");

    expect((await t.call("finish_lesson", { summary: "Done" })).error).toContain("open lesson");
    expect(
      (await t.call("open_lesson", { title: "Limits", goal: "g", first_message: "m" }, lessonId))
        .error,
    ).toContain("course chat");
  });

  it("saves the plan, and finishes only once nothing is owed, posting the summary", async () => {
    const t = await tutor();
    const { lessonId } = await t.open("Chain rule");
    const steps = [
      { text: "Composite functions", status: "done" },
      { text: "Practice", status: "doing" },
    ];
    expect((await t.call("update_lesson_plan", { steps }, lessonId)).ok).toBe(true);
    expect((await prisma.thread.findUniqueOrThrow({ where: { id: lessonId } })).lessonPlan).toEqual(
      { steps },
    );
    await askBotQuizQuestion(
      prisma,
      { spaceId, botId: t.bot.id, userId },
      {
        runId: "earlier-run",
        userId,
        threadId: lessonId!,
        purpose: "practice",
        concept: { key: "chain-rule", label: "Chain rule" },
        question: "Differentiate (2x + 1)^3.",
      },
    );
    expect((await t.call("finish_lesson", { summary: "Done" }, lessonId)).error).toContain(
      "record_answer",
    );
    await prisma.botQuizQuestion.updateMany({
      where: { threadId: lessonId },
      data: { state: "judged", result: "correct", answeredAt: new Date() },
    });

    expect(
      await t.call("finish_lesson", { summary: "You can now use the chain rule." }, lessonId),
    ).toMatchObject({ ok: true });
    expect(
      (await prisma.thread.findUniqueOrThrow({ where: { id: lessonId } })).resolvedAt,
    ).not.toBe(null);
    expect((await t.posted(t.chat.id)).at(-1)).toEqual([
      { kind: "lesson", lessonId, title: "Chain rule" },
      { kind: "text", text: "You can now use the chain rule." },
    ]);
    expect((await t.call("finish_lesson", { summary: "Again" }, lessonId)).error).toContain(
      "open lesson",
    );
  });

  it("gives a lesson's turns its title and plan, and the course chat's none", async () => {
    const t = await tutor();
    const { lessonId } = await t.open("Chain rule");
    await t.call(
      "update_lesson_plan",
      { steps: [{ text: "Practice", status: "doing" }] },
      lessonId,
    );
    const context = (id: string, lesson: boolean) =>
      loadCourseProgressContext(prisma, t.bot, userId, { id, lesson }, new Date());

    expect(await context(lessonId!, true)).toContain(
      "<lesson>\nTitle: Chain rule\nPlan:\n1. [doing] Practice\n</lesson>",
    );
    expect((await context(t.chat.id, false)) ?? "").not.toContain("<lesson>");
  });
});
