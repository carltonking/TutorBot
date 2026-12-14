import {
  ANSWER_OFF_CARD_NOTE,
  ANSWER_RESULTS,
  askUserRefusal,
  CARD_FEEDBACK_NOTE,
  conceptKey,
  diagnosticLimitRefusal,
  hasCourseTutorInstructions,
  heldQuizUnseen,
  MAX_DIAGNOSTIC_PROBES,
  MIN_FEEDBACK_LENGTH,
  MIN_TEACHING_LENGTH,
  notTaughtRefusal,
  openQuestionSince,
  owedBeforeAsking,
  questionHeld,
  quizAnswerKeyError,
  quizHeld,
  quizRefusal,
  recordAnswerRefusal,
  SECURE_LEVEL,
  similarConcept,
} from "@rakazo/core";
import type { TeachingThread } from "@rakazo/db";
import {
  askBotQuizQuestion,
  botWroteSince,
  claimBotConceptProbe,
  correctQuizVerdict,
  countBotDiagnosticsSince,
  getBotConcept,
  lastTaughtAt,
  latestBotQuizQuestion,
  latestJudgedQuestion,
  learnerTeaching,
  learnerWroteSince,
  listBotConceptKeys,
  markBotConceptTaught,
  markBotQuizQuestionRecorded,
  recordBotConceptAnswer,
  recordOffCardAnswer,
  recordQuizResult,
  requestBotExplanationInTransaction,
  setLearnerTeachFirst,
} from "@rakazo/db";
import { z } from "zod";
import { loadTeachingDebt } from "../../bots/teaching-debt.js";
import { automated } from "../../messaging/automated-messages.prompt.js";
import {
  CORRECT_VERDICT_TOOL,
  EXPLAIN_FIRST_TOOL,
  MARK_TAUGHT_TOOL,
  QUIZ_TOOL,
  RECORD_ANSWER_TOOL,
  TEACH_FIRST_TOOL,
} from "../../tools/builtin-teaching.tool-definition.js";
import type { RunContext } from "../assembly/run-context.js";
import { argsError } from "../turn/tool-args.js";
import { refusal } from "../turn/tool-refusal.js";
import type { ToolCall, ToolHandlers } from "./run-tool-gate.js";

const Concept = z.string().trim().min(1).max(80);
const Feedback = z.string().trim().max(400);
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
  feedback: Feedback.optional(),
  answer: z.string().trim().min(1).max(800).optional(),
  misconception: z.string().optional(),
});
const ExplainFirstSchema = z.object({ about: z.string().trim().min(1).max(200) });
const CorrectVerdictSchema = z.object({
  concept: Concept,
  result: z.enum(["correct", "helped", "wrong"]),
  feedback: Feedback.min(MIN_FEEDBACK_LENGTH),
});
const TeachFirstSchema = z.object({ teach_first: z.boolean() });

const CORRECTION_REFUSALS = {
  not_recorded: "No recorded verdict on that concept to correct.",
  unchanged: "That is already the recorded result.",
  later_answer:
    "A later answer on that concept is already recorded; record the next one as usual instead.",
} as const;

function unavailable(ctx: RunContext, name: string) {
  return ctx.tools.offered.some((tool) => tool.name === name)
    ? undefined
    : refusal("teaching_unavailable", `${name} is only for a course tutor.`);
}

function conceptScope(ctx: RunContext) {
  return { spaceId: ctx.bot.spaceId, botId: ctx.bot.id, userId: ctx.run.userId };
}

function now(ctx: RunContext) {
  return ctx.deps.now?.() ?? new Date();
}

function threadOf(ctx: RunContext) {
  return ctx.source.conversationThreadId ?? ctx.run.threadId;
}

/** The chat whose questions and requests hold this run's next question. */
export function teachingThread(ctx: RunContext): TeachingThread {
  return { id: threadOf(ctx), lesson: ctx.source.lessonThread === true };
}

/**
 * The concept of the learner's latest answer while the tutor has written them nothing since it:
 * no words in this attempt, which starts after the answer it resumes on, and no message after
 * the answer. An answer the tutor already replied to in an earlier turn needs nothing more.
 */
async function unansweredConcept(
  ctx: RunContext,
  debt: Awaited<ReturnType<typeof loadTeachingDebt>>,
): Promise<string | undefined> {
  if (ctx.state.reply.writtenChars > 0) return undefined;
  const { latest, answeredAt } = debt;
  if (!latest || !answeredAt || (latest.state !== "judged" && latest.state !== "answered"))
    return undefined;
  return (await botWroteSince(ctx.deps.prisma, threadOf(ctx), answeredAt))
    ? undefined
    : latest.concept;
}

type Reply = RunContext["state"]["reply"];

/** How much the tutor had written in this attempt when it last marked a concept taught. */
const writtenAtLastTaught = new WeakMap<Reply, number>();

/**
 * The latest quiz card held in this attempt that should still reach the learner, until a card is
 * shown: one held for the tutor's words on the last answer, or for teaching its concept first.
 */
const unseenHeldQuiz = new WeakMap<Reply, { concept: string; needs: "words" | "teaching" }>();
/** Attempts already continued once for an unseen held card. */
const continuedForHeldQuiz = new WeakSet<Reply>();

/**
 * A quiz card a lesson rule holds back: a normal result for the tutor to act on, not a failure.
 * `needs` marks a hold the tutor clears by writing or teaching, after which the card is due.
 */
function holdQuiz(
  ctx: RunContext,
  call: ToolCall,
  reason: string,
  held?: { concept: string; needs: "words" | "teaching" },
) {
  if (held) unseenHeldQuiz.set(ctx.state.reply, held);
  return call.finish({ ok: false, held: quizHeld(reason) });
}

/**
 * A note that continues the turn once when it ends with a held card the learner never saw, so the
 * tutor teaches or writes and then shows it, instead of asking it as plain text. Keyed only on a
 * hold recorded in this attempt, never on what the reply says.
 */
export function heldQuizFollowUp(ctx: RunContext): string | undefined {
  const { reply } = ctx.state;
  const held = unseenHeldQuiz.get(reply);
  if (!held || continuedForHeldQuiz.has(reply)) return undefined;
  continuedForHeldQuiz.add(reply);
  return automated(heldQuizUnseen(held.concept, held.needs));
}

async function signal(ctx: RunContext, shown: { threadId: string; seq: number } | undefined) {
  if (shown) await ctx.deps.events.notify(shown.threadId, shown.seq);
}

/**
 * Why a course tutor's ask_user card is held back, or undefined. Other bots ask freely.
 * Nothing new is asked while a verdict or explanation is owed, and during a lesson questions go
 * through quiz.
 */
export async function askUserRefusalFor(ctx: RunContext): Promise<string | undefined> {
  if (!hasCourseTutorInstructions(ctx.bot.instructions ?? undefined)) return undefined;
  const debt = await loadTeachingDebt(
    ctx.deps.prisma,
    conceptScope(ctx),
    teachingThread(ctx),
    now(ctx),
  );
  const refused = askUserRefusal({ debt, inLesson: Boolean(debt.latest) });
  return refused && questionHeld(refused);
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
    const { reply } = ctx.state;
    if (reply.writtenChars - (writtenAtLastTaught.get(reply) ?? 0) < MIN_TEACHING_LENGTH)
      return call.finish({ error: notTaughtRefusal(label) });
    await markBotConceptTaught(ctx.deps.prisma, conceptScope(ctx), { key, label }, ctx.runId);
    writtenAtLastTaught.set(reply, reply.writtenChars);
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
    const thread = teachingThread(ctx);
    const at = now(ctx);
    const since = openQuestionSince(at);
    const [concept, debt, learner, taughtAt] = await Promise.all([
      getBotConcept(prisma, scope, key),
      loadTeachingDebt(prisma, scope, thread, at),
      learnerTeaching(prisma, ctx.run.userId),
      lastTaughtAt(prisma, scope),
    ]);
    const similar = concept
      ? undefined
      : similarConcept(key, await listBotConceptKeys(prisma, scope));
    const streakSince = taughtAt && taughtAt > since ? taughtAt : since;
    const unanswered = await unansweredConcept(ctx, debt);
    const refused = quizRefusal({
      concept: label,
      purpose,
      debt,
      taught: Boolean(concept?.taughtAt),
      known: (concept?.level ?? 0) > 0 || (concept?.correctCount ?? 0) > 0,
      missed: Boolean(concept && concept.answerCount > 0 && concept.correctCount === 0),
      probeCount: concept?.probeCount ?? 0,
      diagnosticStreak:
        purpose === "diagnostic"
          ? await countBotDiagnosticsSince(prisma, scope, thread, streakSince)
          : 0,
      teachFirst: learner.teachFirst,
      ...(similar ? { similar: similar.label } : {}),
      ...(unanswered ? { unanswered } : {}),
    });
    if (refused) {
      // A verdict or explanation still owed, or a concept to rename, needs no card after it.
      const needs =
        owedBeforeAsking(debt) || (!unanswered && similar)
          ? undefined
          : unanswered
            ? "words"
            : "teaching";
      return holdQuiz(ctx, call, refused, needs && { concept: label, needs });
    }
    if (
      purpose === "diagnostic" &&
      !(await claimBotConceptProbe(prisma, scope, { key, label }, MAX_DIAGNOSTIC_PROBES))
    ) {
      return holdQuiz(ctx, call, diagnosticLimitRefusal(label), {
        concept: label,
        needs: "teaching",
      });
    }
    await askBotQuizQuestion(prisma, scope, {
      runId: ctx.runId,
      userId: ctx.run.userId,
      threadId: thread.id,
      purpose,
      concept: { key, label },
      question,
      ...(answerKey.options ? answerKey : {}),
    });
    unseenHeldQuiz.delete(ctx.state.reply);
    return call.finish({ ok: true });
  },
  async [RECORD_ANSWER_TOOL](ctx, call) {
    const unoffered = unavailable(ctx, RECORD_ANSWER_TOOL);
    if (unoffered) return unoffered;
    const parsed = RecordAnswerSchema.safeParse(call.args);
    if (!parsed.success) return call.finish({ error: argsError(parsed.error) });
    const { concept: label, result, feedback, answer: judged, misconception } = parsed.data;
    const key = conceptKey(label);
    if (!key) return call.finish({ error: "Name the concept in words." });
    const { prisma } = ctx.deps;
    const scope = conceptScope(ctx);
    const at = now(ctx);
    const thread = teachingThread(ctx);
    const [latest, learner] = await Promise.all([
      latestBotQuizQuestion(prisma, scope, thread, openQuestionSince(at)),
      learnerTeaching(prisma, ctx.run.userId),
    ]);
    // The card already judged and recorded a picked option; the tutor's first call about it
    // cannot replace that with its own claim. Later answers on the concept record as usual.
    if (latest?.state === "judged" && latest.conceptKey === key && !latest.recordedAt) {
      await markBotQuizQuestionRecorded(prisma, latest.id, at);
      return call.finish({
        ok: true,
        concept: latest.conceptLabel,
        note: "The quiz card already judged and recorded this answer. If its key was wrong, use correct_verdict.",
      });
    }
    const awaiting =
      latest &&
      latest.conceptKey === key &&
      latest.result === null &&
      (latest.state === "asked" || latest.state === "answered")
        ? latest
        : undefined;
    // An answer to the tutor's open question settles it, and the learner sees the verdict on
    // its card whatever the tutor writes.
    if (awaiting) {
      const answered =
        result === "skipped" &&
        (awaiting.state === "answered" ||
          (await learnerWroteSince(prisma, thread.id, awaiting.createdAt)));
      const refused = recordAnswerRefusal({ result, ...(feedback ? { feedback } : {}), answered });
      if (refused) return call.finish({ error: refused });
      const settled = await recordQuizResult(prisma, awaiting, {
        userId: scope.userId,
        result,
        ...(feedback ? { feedback } : {}),
        ...(judged ? { answer: judged } : {}),
        ...(misconception ? { misconception } : {}),
        timeZone: learner.timeZone,
        now: at,
      });
      await signal(ctx, settled.shown);
      return call.finish({
        ok: true,
        concept: awaiting.conceptLabel,
        ...(result === "skipped" ? {} : { note: CARD_FEEDBACK_NOTE }),
        ...(settled.concept
          ? {
              secure: settled.concept.level >= SECURE_LEVEL,
              ...(settled.concept.dueAt ? { nextReview: settled.concept.dueAt.toISOString() } : {}),
            }
          : {}),
      });
    }
    if (result === "skipped") return call.finish({ ok: true, concept: label });
    const answer = { result, ...(misconception ? { misconception } : {}) };
    // An answer to a question asked in plain text becomes an answered question of its own, unless
    // a card on another concept still waits: that one's verdict stays owed.
    const cardOpen =
      latest && latest.result === null && (latest.state === "asked" || latest.state === "answered");
    const recorded = cardOpen
      ? (
          await prisma.$transaction((tx) =>
            recordBotConceptAnswer(tx, scope, { key, label }, answer, at, learner.timeZone),
          )
        ).concept
      : await recordOffCardAnswer(prisma, scope, {
          runId: ctx.runId,
          userId: ctx.run.userId,
          threadId: thread.id,
          concept: { key, label },
          ...answer,
          ...(feedback ? { feedback } : {}),
          timeZone: learner.timeZone,
          now: at,
        });
    return call.finish({
      ok: true,
      concept: recorded.label,
      secure: recorded.level >= SECURE_LEVEL,
      ...(recorded.dueAt ? { nextReview: recorded.dueAt.toISOString() } : {}),
      note: ANSWER_OFF_CARD_NOTE,
    });
  },
  async [EXPLAIN_FIRST_TOOL](ctx, call) {
    const unoffered = unavailable(ctx, EXPLAIN_FIRST_TOOL);
    if (unoffered) return unoffered;
    const parsed = ExplainFirstSchema.safeParse(call.args);
    if (!parsed.success) return call.finish({ error: argsError(parsed.error) });
    const { prisma } = ctx.deps;
    const scope = conceptScope(ctx);
    const at = now(ctx);
    const thread = teachingThread(ctx);
    const latest = await latestBotQuizQuestion(prisma, scope, thread, openQuestionSince(at));
    await prisma.$transaction(async (tx) => {
      // Their answer to the open question was that they cannot answer it yet: it waits on the
      // explanation, and its concept counts as not taught.
      if (
        latest &&
        latest.result === null &&
        (latest.state === "asked" || latest.state === "answered")
      ) {
        await tx.botQuizQuestion.update({
          where: { id: latest.id },
          data: { state: "explain", answeredAt: latest.answeredAt ?? at },
        });
        await tx.botConcept.updateMany({
          where: { botId: scope.botId, userId: scope.userId, key: latest.conceptKey },
          data: { taughtAt: null },
        });
      }
      await requestBotExplanationInTransaction(tx, {
        spaceId: scope.spaceId,
        userId: ctx.run.userId,
        botId: scope.botId,
        threadId: thread.id,
        about: parsed.data.about,
        requestedAt: at,
      });
    });
    return call.finish({
      ok: true,
      note: "Explain it now and end your turn; the next question waits for their reply.",
    });
  },
  async [CORRECT_VERDICT_TOOL](ctx, call) {
    const unoffered = unavailable(ctx, CORRECT_VERDICT_TOOL);
    if (unoffered) return unoffered;
    const parsed = CorrectVerdictSchema.safeParse(call.args);
    if (!parsed.success) return call.finish({ error: argsError(parsed.error) });
    const key = conceptKey(parsed.data.concept);
    if (!key) return call.finish({ error: "Name the concept in words." });
    const { prisma } = ctx.deps;
    const scope = conceptScope(ctx);
    const at = now(ctx);
    const [question, learner] = await Promise.all([
      latestJudgedQuestion(prisma, scope, key, openQuestionSince(at)),
      learnerTeaching(prisma, ctx.run.userId),
    ]);
    if (!question) return call.finish({ error: CORRECTION_REFUSALS.not_recorded });
    const corrected = await correctQuizVerdict(prisma, question, {
      userId: scope.userId,
      result: parsed.data.result,
      feedback: parsed.data.feedback,
      timeZone: learner.timeZone,
    });
    if ("refused" in corrected)
      return call.finish({ error: CORRECTION_REFUSALS[corrected.refused] });
    await signal(ctx, corrected.shown);
    return call.finish({
      ok: true,
      concept: question.conceptLabel,
      secure: corrected.concept.level >= SECURE_LEVEL,
      ...(corrected.concept.dueAt ? { nextReview: corrected.concept.dueAt.toISOString() } : {}),
    });
  },
  async [TEACH_FIRST_TOOL](ctx, call) {
    const unoffered = unavailable(ctx, TEACH_FIRST_TOOL);
    if (unoffered) return unoffered;
    const parsed = TeachFirstSchema.safeParse(call.args);
    if (!parsed.success) return call.finish({ error: argsError(parsed.error) });
    await setLearnerTeachFirst(ctx.deps.prisma, ctx.run.userId, parsed.data.teach_first);
    return call.finish({ ok: true, teachFirst: parsed.data.teach_first });
  },
};
