import type { LatestQuestion, QuizQuestionState } from "@rakazo/core";
import {
  ANSWER_RESULTS,
  conceptKey,
  diagnosticLimitRefusal,
  MAX_DIAGNOSTIC_PROBES,
  openQuestionSince,
  pollUntil,
  QUIZ_QUESTION_STATES,
  quizAnswerKeyError,
  quizRefusal,
  SECURE_LEVEL,
} from "@rakazo/core";
import {
  askBotQuizQuestion,
  claimBotConceptProbe,
  getBotConcept,
  latestBotQuizQuestion,
  markBotConceptTaught,
  markBotQuizQuestionRecorded,
  recordBotConceptAnswer,
  storedMessageBlocks,
} from "@rakazo/db";
import { z } from "zod";
import {
  MARK_TAUGHT_TOOL,
  QUIZ_TOOL,
  RECORD_ANSWER_TOOL,
} from "../../tools/builtin-teaching.tool-definition.js";
import type { RunContext } from "../assembly/run-context.js";
import { runPromotesMidTurnNarration } from "../assembly/run-replies.prompt.js";
import { argsError } from "../turn/tool-args.js";
import { refusal } from "../turn/tool-refusal.js";
import type { ToolCall, ToolHandlers } from "./run-tool-gate.js";

const Concept = z.string().trim().min(1).max(80);
const MarkTaughtSchema = z.object({ concept: Concept });
const QuizSchema = z.object({
  concept: Concept,
  purpose: z.enum(["diagnostic", "practice"]),
  question: z.string(),
  options: z.array(z.string()).optional(),
  correct_option: z.string().optional(),
  explanation: z.string().optional(),
});
const RecordAnswerSchema = z.object({
  concept: Concept,
  result: z.enum(ANSWER_RESULTS),
  misconception: z.string().optional(),
});
/** The stream consumer is usually already past the text before this call; this covers the rest. */
const STREAM_CATCH_UP_MS = 2_000;
/** Messages read to find the tutor's reply to an answer; a reply follows within a few. */
const REPLY_LOOKBACK_MESSAGES = 20;

function unavailable(ctx: RunContext, name: string) {
  return ctx.tools.offered.some((tool) => tool.name === name)
    ? undefined
    : refusal("teaching_unavailable", `${name} is only for a course tutor.`);
}

function conceptScope(ctx: RunContext) {
  return { spaceId: ctx.bot.spaceId, botId: ctx.bot.id };
}

function now(ctx: RunContext) {
  return ctx.deps.now?.() ?? new Date();
}

function questionState(state: string): QuizQuestionState {
  return QUIZ_QUESTION_STATES.find((known) => known === state) ?? "asked";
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

/**
 * Whether the learner can see something the tutor wrote after `since`: a chat message with text,
 * or text this run wrote before the current call, which is posted whole ahead of the next
 * question card. Text folded into a collapsed step does not count.
 */
async function tutorRepliedSince(ctx: RunContext, call: ToolCall, since: Date): Promise<boolean> {
  await replyCaughtUp(ctx, call);
  if (runPromotesMidTurnNarration(ctx.run.trigger) && ctx.state.reply.assembled.trim()) {
    return true;
  }
  const rows = await ctx.deps.prisma.message.findMany({
    where: {
      threadId: ctx.source.conversationThreadId ?? ctx.run.threadId,
      role: "bot",
      botId: ctx.bot.id,
      createdAt: { gt: since },
    },
    orderBy: { seq: "desc" },
    take: REPLY_LOOKBACK_MESSAGES,
    select: { id: true, blocks: true },
  });
  return rows.some((row) =>
    storedMessageBlocks(row).some((block) => block.kind === "text" && block.text.trim()),
  );
}

async function latestQuestion(
  ctx: RunContext,
  call: ToolCall,
): Promise<LatestQuestion | undefined> {
  const question = await latestBotQuizQuestion(
    ctx.deps.prisma,
    conceptScope(ctx),
    openQuestionSince(now(ctx)),
  );
  if (!question) return undefined;
  const state = questionState(question.state);
  const owesReply = state === "answered" || state === "explain";
  return {
    concept: question.conceptLabel,
    state,
    recorded: Boolean(question.recordedAt),
    repliedSince:
      owesReply && question.answeredAt
        ? await tutorRepliedSince(ctx, call, question.answeredAt)
        : false,
  };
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
    await markBotConceptTaught(ctx.deps.prisma, conceptScope(ctx), { key, label }, ctx.runId);
    return call.finish({ ok: true, concept: label });
  },
  /** Decides whether the card may be shown; the runtime shows it when this answers ok. */
  async [QUIZ_TOOL](ctx, call) {
    const unoffered = unavailable(ctx, QUIZ_TOOL);
    if (unoffered) return unoffered;
    const parsed = QuizSchema.safeParse(call.args);
    if (!parsed.success) return call.finish({ error: argsError(parsed.error) });
    const { concept: label, purpose, question, options } = parsed.data;
    const answerKey = {
      ...(options ? { options } : {}),
      ...(parsed.data.correct_option === undefined
        ? {}
        : { correctOption: parsed.data.correct_option }),
      ...(parsed.data.explanation === undefined ? {} : { explanation: parsed.data.explanation }),
    };
    const keyError = quizAnswerKeyError(answerKey);
    if (keyError) return call.finish({ error: keyError });
    const key = conceptKey(label);
    if (!key) return call.finish({ error: "Name the concept in words." });
    const { prisma } = ctx.deps;
    const scope = conceptScope(ctx);
    const [concept, latest] = await Promise.all([
      getBotConcept(prisma, scope, key),
      latestQuestion(ctx, call),
    ]);
    const refused = quizRefusal({
      concept: label,
      purpose,
      ...(latest ? { latest } : {}),
      taught: Boolean(concept?.taughtAt),
      known: (concept?.level ?? 0) > 0,
      probeCount: concept?.probeCount ?? 0,
    });
    if (refused) return call.finish({ error: refused });
    if (
      purpose === "diagnostic" &&
      !(await claimBotConceptProbe(prisma, scope, { key, label }, MAX_DIAGNOSTIC_PROBES))
    ) {
      return call.finish({ error: diagnosticLimitRefusal(label) });
    }
    await askBotQuizQuestion(prisma, scope, {
      runId: ctx.runId,
      concept: { key, label },
      question,
      ...(answerKey.options ? answerKey : {}),
    });
    return call.finish({ ok: true });
  },
  async [RECORD_ANSWER_TOOL](ctx, call) {
    const unoffered = unavailable(ctx, RECORD_ANSWER_TOOL);
    if (unoffered) return unoffered;
    const parsed = RecordAnswerSchema.safeParse(call.args);
    if (!parsed.success) return call.finish({ error: argsError(parsed.error) });
    const { concept: label, result, misconception } = parsed.data;
    const key = conceptKey(label);
    if (!key) return call.finish({ error: "Name the concept in words." });
    const { prisma } = ctx.deps;
    const scope = conceptScope(ctx);
    const latest = await latestBotQuizQuestion(prisma, scope, openQuestionSince(now(ctx)));
    // The card already judged and recorded a picked option; the tutor's first call about it
    // cannot replace that with its own claim. Later answers on the concept record as usual.
    if (latest?.state === "judged" && latest.conceptKey === key && !latest.recordedAt) {
      await markBotQuizQuestionRecorded(prisma, latest.id, now(ctx));
      return call.finish({
        ok: true,
        concept: latest.conceptLabel,
        note: "The quiz card already judged and recorded this answer.",
      });
    }
    const recorded = await recordBotConceptAnswer(
      prisma,
      scope,
      { key, label },
      { result, ...(misconception ? { misconception } : {}) },
      now(ctx),
    );
    if (latest && !latest.recordedAt)
      await markBotQuizQuestionRecorded(prisma, latest.id, now(ctx));
    return call.finish({
      ok: true,
      concept: recorded.label,
      secure: recorded.level >= SECURE_LEVEL,
      ...(recorded.dueAt ? { nextReview: recorded.dueAt.toISOString() } : {}),
    });
  },
};
