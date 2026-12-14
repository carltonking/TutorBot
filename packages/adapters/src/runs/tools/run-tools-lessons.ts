import type { MessageBlock } from "@rakazo/contracts";
import { LessonPlanSchema, LessonTitleSchema } from "@rakazo/contracts";
import { hasCourseTutorInstructions, lessonOpeningPrompt, owedBeforeAsking } from "@rakazo/core";
import type { Prisma } from "@rakazo/db";
import {
  appendEventInTransaction,
  assertRunCanWriteHistory,
  createThreadMessageInTransaction,
  LessonLimitError,
  lessonPlanOf,
  lessonStateOf,
  lessonsOf,
  openLessonInTransaction,
  resolveLesson,
  saveLessonPlan,
  THREAD_LOCK_TRANSACTION_OPTIONS,
  workingRun,
} from "@rakazo/db";
import { bestEffort } from "@rakazo/logging";
import { z } from "zod";
import { loadTeachingDebt } from "../../bots/teaching-debt.js";
import {
  FINISH_LESSON_TOOL,
  LESSON_FIRST_MESSAGE_MAX_LENGTH,
  LESSON_GOAL_MAX_LENGTH,
  LESSON_STATUS_TOOL,
  LESSON_SUMMARY_MAX_LENGTH,
  OPEN_LESSON_TOOL,
  UPDATE_LESSON_PLAN_TOOL,
} from "../../tools/builtin-lessons.tool-definition.js";
import type { RunContext } from "../assembly/run-context.js";
import { runLeaseFor } from "../assembly/run-messages.js";
import { argsError } from "../turn/tool-args.js";
import { refusal } from "../turn/tool-refusal.js";
import { wakeRun } from "../wakeups/wake-run.js";
import type { ToolHandlers } from "./run-tool-gate.js";
import { teachingThread } from "./run-tools-teaching.js";

const OpenLessonSchema = z.object({
  title: LessonTitleSchema,
  goal: z.string().trim().min(1).max(LESSON_GOAL_MAX_LENGTH),
  first_message: z.string().trim().min(1).max(LESSON_FIRST_MESSAGE_MAX_LENGTH),
});
const FinishLessonSchema = z.object({
  summary: z.string().trim().min(1).max(LESSON_SUMMARY_MAX_LENGTH),
});

/**
 * The chat this run is in when the tool fits it: the tutor's course chat for the course chat's
 * tools, an open lesson of the tutor's for a lesson's. Offering decided the same, but a run can
 * outlive what it was offered (a lesson finished meanwhile), so each call checks again.
 */
async function lessonChat(ctx: RunContext, name: string, where: "course" | "lesson") {
  const thread = teachingThread(ctx);
  const offered = ctx.tools.offered.some((tool) => tool.name === name);
  if (
    offered &&
    hasCourseTutorInstructions(ctx.bot.instructions ?? undefined) &&
    thread.lesson === (where === "lesson")
  ) {
    const found = await ctx.deps.prisma.thread.findFirst({
      where: {
        id: thread.id,
        spaceId: ctx.bot.spaceId,
        ...(where === "lesson" ? lessonsOf(ctx.bot.id, true) : { botId: ctx.bot.id }),
      },
      select: { id: true },
    });
    if (found) return { threadId: found.id };
  }
  return refusal(
    "lesson_unavailable",
    where === "lesson"
      ? `${name} is only for an open lesson of a course tutor.`
      : `${name} is only for a course tutor's course chat.`,
  );
}

/** A bot message posted from a run into another of its tutor's chats, with its event. */
async function postInTransaction(
  tx: Prisma.TransactionClient,
  ctx: RunContext,
  threadId: string,
  blocks: MessageBlock[],
) {
  const message = await createThreadMessageInTransaction(tx, {
    threadId,
    role: "bot",
    blocks,
    botId: ctx.bot.id,
  });
  return appendEventInTransaction(tx, {
    spaceId: ctx.bot.spaceId,
    threadId,
    botId: ctx.bot.id,
    type: "thread.message.created",
    payload: { messageId: message.id, role: "bot", blocks },
  });
}

/** After a commit that changed which lessons are open or how they read in the sidebar. */
function signalRoster(ctx: RunContext) {
  return bestEffort(
    "lesson roster signal",
    ctx.deps.events.publishRosterChange?.({ spaceIds: [ctx.bot.spaceId] }) ?? Promise.resolve(),
  );
}

export const lessonTools: ToolHandlers = {
  async [OPEN_LESSON_TOOL](ctx, call) {
    const chat = await lessonChat(ctx, OPEN_LESSON_TOOL, "course");
    if ("error" in chat) return chat;
    const parsed = OpenLessonSchema.safeParse(call.args);
    if (!parsed.success) return call.finish({ error: argsError(parsed.error) });
    const { title, goal, first_message: firstMessage } = parsed.data;
    const { deps } = ctx;
    let committed;
    try {
      committed = await deps.prisma.$transaction(async (tx) => {
        await assertRunCanWriteHistory(tx, ctx.runId, { lease: runLeaseFor(deps, ctx.runId) });
        const lesson = await openLessonInTransaction(tx, {
          spaceId: ctx.bot.spaceId,
          userId: ctx.run.userId,
          botId: ctx.bot.id,
          title,
          state: "working",
        });
        const card = await postInTransaction(tx, ctx, chat.threadId, [
          { kind: "lesson", lessonId: lesson.id, title: lesson.title },
        ]);
        if (lesson.reused) return { lesson, card, started: undefined };
        // The lesson's first turn is the learner's own, as if they had asked there: the tutor
        // teaches at once with every tool a turn of theirs has. The queued run is the durable
        // record: the wake after commit starts it, and recovery starts it if that wake is lost.
        const task = await tx.task.create({
          data: {
            spaceId: ctx.bot.spaceId,
            botId: ctx.bot.id,
            threadId: lesson.id,
            userId: ctx.run.userId,
            prompt: lessonOpeningPrompt({ title, goal, firstMessage }),
            status: "queued",
          },
        });
        const run = await tx.run.create({
          data: {
            spaceId: ctx.bot.spaceId,
            botId: ctx.bot.id,
            threadId: lesson.id,
            taskId: task.id,
            userId: ctx.run.userId,
            status: "queued",
            trigger: "user",
          },
          select: { id: true },
        });
        return { lesson, card, started: run.id };
      }, THREAD_LOCK_TRANSACTION_OPTIONS);
    } catch (error) {
      if (error instanceof LessonLimitError)
        return call.finish({ error: `${error.message} Ask the learner which one to finish.` });
      throw error;
    }
    await deps.events.notify(chat.threadId, committed.card.seq);
    if (committed.started) await wakeRun(deps.jobs, committed.started);
    await signalRoster(ctx);
    return call.finish({
      ok: true,
      lessonId: committed.lesson.id,
      title: committed.lesson.title,
      ...(committed.started
        ? { started: true }
        : { reused: true, note: "This lesson was already open; its link is posted again." }),
    });
  },

  async [LESSON_STATUS_TOOL](ctx, call) {
    const chat = await lessonChat(ctx, LESSON_STATUS_TOOL, "course");
    if ("error" in chat) return chat;
    const lessons = await ctx.deps.prisma.thread.findMany({
      where: { spaceId: ctx.bot.spaceId, ...lessonsOf(ctx.bot.id, true) },
      orderBy: { createdAt: "asc" },
      select: { id: true, title: true, lessonPlan: true, resolvedAt: true, ...workingRun },
    });
    return call.finish({
      lessons: lessons.map((lesson) => {
        const { steps } = lessonPlanOf(lesson);
        return {
          title: lesson.title ?? "",
          state: lessonStateOf(lesson),
          steps_done: steps.filter((step) => step.status === "done").length,
          steps: steps.length,
          doing: steps.find((step) => step.status === "doing")?.text,
        };
      }),
    });
  },

  async [UPDATE_LESSON_PLAN_TOOL](ctx, call) {
    const chat = await lessonChat(ctx, UPDATE_LESSON_PLAN_TOOL, "lesson");
    if ("error" in chat) return chat;
    const parsed = LessonPlanSchema.safeParse(call.args);
    if (!parsed.success) return call.finish({ error: argsError(parsed.error) });
    await saveLessonPlan(ctx.deps.prisma, chat.threadId, parsed.data);
    const event = await ctx.deps.prisma.$transaction((tx) =>
      appendEventInTransaction(tx, {
        spaceId: ctx.bot.spaceId,
        threadId: chat.threadId,
        botId: ctx.bot.id,
        type: "lesson.updated",
        payload: {},
      }),
    );
    await ctx.deps.events.notify(chat.threadId, event.seq);
    return call.finish({ ok: true, steps: parsed.data.steps.length });
  },

  async [FINISH_LESSON_TOOL](ctx, call) {
    const chat = await lessonChat(ctx, FINISH_LESSON_TOOL, "lesson");
    if ("error" in chat) return chat;
    const parsed = FinishLessonSchema.safeParse(call.args);
    if (!parsed.success) return call.finish({ error: argsError(parsed.error) });
    const { deps } = ctx;
    const now = deps.now?.() ?? new Date();
    const debt = await loadTeachingDebt(
      deps.prisma,
      { spaceId: ctx.bot.spaceId, botId: ctx.bot.id },
      { id: chat.threadId, lesson: true },
      now,
    );
    const owed = owedBeforeAsking(debt);
    if (owed)
      return call.finish({
        error: `Not finished: ${owed} Do that first, then call finish_lesson again.`,
      });
    const committed = await deps.prisma.$transaction(async (tx) => {
      await assertRunCanWriteHistory(tx, ctx.runId, { lease: runLeaseFor(deps, ctx.runId) });
      const lesson = await tx.thread.findUniqueOrThrow({
        where: { id: chat.threadId },
        select: { title: true },
      });
      if (!(await resolveLesson(tx, { botId: ctx.bot.id, threadId: chat.threadId }, now)))
        return undefined;
      const courseChat = await tx.thread.findFirstOrThrow({
        where: { botId: ctx.bot.id },
        select: { id: true },
      });
      const posted = await postInTransaction(tx, ctx, courseChat.id, [
        { kind: "lesson", lessonId: chat.threadId, title: lesson.title ?? "" },
        { kind: "text", text: parsed.data.summary },
      ]);
      const ended = await appendEventInTransaction(tx, {
        spaceId: ctx.bot.spaceId,
        threadId: chat.threadId,
        botId: ctx.bot.id,
        type: "lesson.updated",
        payload: {},
      });
      return { courseChatId: courseChat.id, posted: posted.seq, ended: ended.seq };
    }, THREAD_LOCK_TRANSACTION_OPTIONS);
    if (!committed) return call.finish({ error: "This lesson is already finished." });
    await deps.events.notify(committed.courseChatId, committed.posted);
    await deps.events.notify(chat.threadId, committed.ended);
    await signalRoster(ctx);
    return call.finish({ ok: true, posted_in_course_chat: true });
  },
};
