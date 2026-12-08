import {
  conceptKey,
  diagnosticLimitRefusal,
  FEEDBACK_MISSING_REFUSAL,
  feedbackMissing,
  lessonGap,
  lessonMissingRefusal,
  MAX_DIAGNOSTIC_PROBES,
  pollUntil,
  quizRefusal,
} from "@rakazo/core";
import {
  claimBotConceptProbe,
  getBotConcept,
  lastTaughtBotConcept,
  markBotConceptTaught,
  storedMessageBlocks,
} from "@rakazo/db";
import { z } from "zod";
import { MARK_TAUGHT_TOOL, QUIZ_TOOL } from "../../tools/builtin-teaching.tool-definition.js";
import type { RunContext } from "../assembly/run-context.js";
import { argsError } from "../turn/tool-args.js";
import { refusal } from "../turn/tool-refusal.js";
import type { ToolCall, ToolHandlers } from "./run-tool-gate.js";

const Concept = z.string().trim().min(1).max(80);
const MarkTaughtSchema = z.object({ concept: Concept });
const QuizSchema = z.object({ concept: Concept, purpose: z.enum(["diagnostic", "practice"]) });

/** Earlier messages read for a lesson: a lesson is a few messages, so a long chat is cut. */
const LESSON_HISTORY_MESSAGES = 60;
/** The stream consumer is usually already past the text before this call; this covers the rest. */
const STREAM_CATCH_UP_MS = 2_000;

function unavailable(ctx: RunContext, name: string) {
  return ctx.tools.offered.some((tool) => tool.name === name)
    ? undefined
    : refusal("teaching_unavailable", `${name} is only for a course tutor.`);
}

/** Waits until the reply has read the text this call follows, which can trail the call. */
async function replyCaughtUp(ctx: RunContext, call: ToolCall) {
  const { reply } = ctx.state;
  await pollUntil(() => reply.toolCalls.some((step) => step.executionId === call.executionId), {
    intervalMs: 25,
    timeoutMs: STREAM_CATCH_UP_MS,
    signal: ctx.context.signal,
    onTimeout: () => undefined,
  });
}

/** Whether the tutor's most recent question before this run has been answered. */
async function lastQuestionAnswered(ctx: RunContext): Promise<boolean> {
  const rows = await ctx.deps.prisma.message.findMany({
    where: {
      threadId: ctx.source.conversationThreadId ?? ctx.run.threadId,
      role: "bot",
      botId: ctx.bot.id,
      NOT: { runId: ctx.runId },
    },
    orderBy: { seq: "desc" },
    take: 1,
    select: { id: true, blocks: true },
  });
  // Only the tutor's latest message counts: once it has written anything after a question
  // was answered, that answer has had its reply, however long ago it was asked.
  const latest = rows[0];
  if (!latest) return false;
  const ask = storedMessageBlocks(latest).findLast((block) => block.kind === "ask");
  return ask?.kind === "ask" && ask.status === "answered";
}

/** What the tutor wrote in the chat since the last lesson was recorded, oldest first. */
async function messagesSinceLastLesson(
  ctx: RunContext,
  call: ToolCall,
  last: {
    taughtAt: Date | null;
    taughtRunId: string | null;
    taughtTextStart: number | null;
  } | null,
): Promise<string[]> {
  const { reply } = ctx.state;
  await replyCaughtUp(ctx, call);
  const rows = await ctx.deps.prisma.message.findMany({
    where: {
      threadId: ctx.source.conversationThreadId ?? ctx.run.threadId,
      role: "bot",
      botId: ctx.bot.id,
      ...(last?.taughtAt ? { createdAt: { gt: last.taughtAt } } : {}),
    },
    orderBy: { seq: "desc" },
    take: LESSON_HISTORY_MESSAGES,
    select: { id: true, blocks: true, runId: true },
  });
  // A reply is saved after the run's calls, so the run that recorded the last lesson holds text
  // from before it. This run's own text is read from the reply as it is being written.
  const earlier = rows
    .reverse()
    .filter((row) => row.runId !== ctx.runId && row.runId !== last?.taughtRunId)
    .map((row) =>
      storedMessageBlocks(row)
        .flatMap((block) => {
          if (block.kind === "text") return [block.text];
          if (block.kind !== "steps") return [];
          return block.steps.flatMap((step) => (step.note ? [step.note] : []));
        })
        .join("\n"),
    );
  const liveStart = last?.taughtRunId === ctx.runId ? (last.taughtTextStart ?? 0) : 0;
  return [...earlier, reply.assembled.slice(liveStart)];
}

export const teachingTools: ToolHandlers = {
  async [MARK_TAUGHT_TOOL](ctx, call) {
    const unoffered = unavailable(ctx, MARK_TAUGHT_TOOL);
    if (unoffered) return unoffered;
    const parsed = MarkTaughtSchema.safeParse(call.args);
    if (!parsed.success) return call.finish({ error: argsError(parsed.error) });
    const label = parsed.data.concept;
    const key = conceptKey(label);
    if (!key) return call.finish({ error: "Name the concept in words." });
    const { prisma } = ctx.deps;
    const scope = { spaceId: ctx.bot.spaceId, botId: ctx.bot.id };
    const existing = await getBotConcept(prisma, scope, key);
    // A call replayed after a pause finds its own record.
    if (existing?.taughtAt && existing.taughtRunId === ctx.runId) {
      return call.finish({ ok: true, concept: existing.label });
    }
    const last = await lastTaughtBotConcept(prisma, scope);
    const gap = lessonGap(await messagesSinceLastLesson(ctx, call, last));
    if (gap) return call.finish({ error: lessonMissingRefusal(label, gap) });
    await markBotConceptTaught(
      prisma,
      scope,
      { key, label },
      { runId: ctx.runId, textStart: ctx.state.reply.assembled.length },
    );
    return call.finish({ ok: true, concept: label });
  },
  /** Decides whether the card may be shown; the runtime shows it when this answers ok. */
  async [QUIZ_TOOL](ctx, call) {
    const unoffered = unavailable(ctx, QUIZ_TOOL);
    if (unoffered) return unoffered;
    const parsed = QuizSchema.safeParse(call.args);
    if (!parsed.success) return call.finish({ error: argsError(parsed.error) });
    const { concept: label, purpose } = parsed.data;
    const key = conceptKey(label);
    if (!key) return call.finish({ error: "Name the concept in words." });
    const { prisma } = ctx.deps;
    const scope = { spaceId: ctx.bot.spaceId, botId: ctx.bot.id };
    const concept = await getBotConcept(prisma, scope, key);
    const refused = quizRefusal({
      concept: label,
      purpose,
      taught: Boolean(concept?.taughtAt),
      probeCount: concept?.probeCount ?? 0,
    });
    if (refused) return call.finish({ error: refused });
    // Every answer gets a verdict before the next question, so the learner knows where they stand.
    await replyCaughtUp(ctx, call);
    if (
      feedbackMissing({
        lastQuestionAnswered: await lastQuestionAnswered(ctx),
        replySoFar: ctx.state.reply.assembled,
      })
    ) {
      return call.finish({ error: FEEDBACK_MISSING_REFUSAL });
    }
    if (
      purpose === "diagnostic" &&
      !(await claimBotConceptProbe(prisma, scope, { key, label }, MAX_DIAGNOSTIC_PROBES))
    ) {
      return call.finish({ error: diagnosticLimitRefusal(label) });
    }
    return call.finish({ ok: true });
  },
};
