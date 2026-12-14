import type { MessageBlock } from "@rakazo/contracts";
import { QUIZ_EXPLAIN_FIRST_ACTION_ID, QUIZ_EXPLANATION_MAX_LENGTH } from "@rakazo/contracts";
import type { AnswerResult, ConceptReview, QuizPurpose, QuizQuestionState } from "@rakazo/core";
import {
  asksForExplanation,
  QUIZ_EXPLAIN_FIRST_NOTE,
  quizVerdictNote,
  reviewAfterAnswer,
} from "@rakazo/core";
import { z } from "zod";
import type { Prisma, PrismaClient } from "../database/client.js";
import { readJsonColumn } from "../database/json-column.js";
import { appendEventInTransaction } from "../threads/events.js";
import { changeMessageBlocks } from "../threads/message-blocks.js";
import type { BotConceptScope } from "./bot-concepts.js";
import {
  conceptReview,
  learnerTeaching,
  recordBotConceptAnswer,
  writeBotConceptReview,
} from "./bot-concepts.js";
import { requestBotExplanationInTransaction } from "./bot-explanation-requests.js";

type QuizQuestionRow = Prisma.BotQuizQuestionGetPayload<Record<string, never>>;
type QuizVerdict = NonNullable<Extract<MessageBlock, { kind: "ask" }>["quizVerdict"]>;

/** A concept's review state as a question stores it from before its answer was recorded. */
const StoredReview = z.object({
  level: z.number().int(),
  dueAt: z.string().nullable(),
  misconception: z.string().nullable(),
  answerCount: z.number().int(),
  correctCount: z.number().int(),
  lastPracticedAt: z.string().nullable(),
});

function storedReview(review: ConceptReview): Prisma.InputJsonObject {
  return {
    ...review,
    dueAt: review.dueAt?.toISOString() ?? null,
    lastPracticedAt: review.lastPracticedAt?.toISOString() ?? null,
  };
}

function reviewFromRow(question: QuizQuestionRow): ConceptReview | undefined {
  if (question.reviewBefore === null) return undefined;
  const stored = readJsonColumn(
    StoredReview,
    question.reviewBefore,
    { table: "bot_quiz_questions", column: "reviewBefore", id: question.id },
    "reject",
  );
  return {
    ...stored,
    dueAt: stored.dueAt ? new Date(stored.dueAt) : null,
    lastPracticedAt: stored.lastPracticedAt ? new Date(stored.lastPracticedAt) : null,
  };
}

/**
 * The chat a tutor's teaching gates read: a lesson thread sees only its own questions, while any
 * other chat also sees questions from before their chat was recorded.
 */
export interface TeachingThread {
  id: string;
  lesson: boolean;
}

function askedIn(thread: TeachingThread): Prisma.BotQuizQuestionWhereInput {
  return thread.lesson
    ? { threadId: thread.id }
    : { OR: [{ threadId: thread.id }, { threadId: null }] };
}

/** A tutor's quiz card: every one offers asking for an explanation first. */
export function isQuizAsk(ask: { actions?: ReadonlyArray<{ id: string }> }): boolean {
  return Boolean(ask.actions?.some((action) => action.id === QUIZ_EXPLAIN_FIRST_ACTION_ID));
}

/** Records a question a tutor is about to show, with its answer key kept off the card. */
export function askBotQuizQuestion(
  prisma: PrismaClient,
  scope: BotConceptScope,
  question: {
    runId: string;
    userId: string;
    threadId: string;
    purpose: QuizPurpose;
    concept: { key: string; label: string };
    question: string;
    correctOption?: string;
    explanation?: string;
  },
) {
  return prisma.botQuizQuestion.create({
    data: {
      spaceId: scope.spaceId,
      botId: scope.botId,
      userId: question.userId,
      runId: question.runId,
      threadId: question.threadId,
      purpose: question.purpose,
      conceptKey: question.concept.key,
      conceptLabel: question.concept.label,
      question: question.question,
      correctOption: question.correctOption?.trim() ?? null,
      explanation: question.explanation?.trim() ?? null,
    },
  });
}

/** The bot's latest question in the chat asked since `since`, which the next one waits on. */
export function latestBotQuizQuestion(
  prisma: PrismaClient,
  scope: Omit<BotConceptScope, "userId">,
  thread: TeachingThread,
  since: Date,
) {
  return prisma.botQuizQuestion.findFirst({
    where: { botId: scope.botId, createdAt: { gte: since }, ...askedIn(thread) },
    orderBy: { createdAt: "desc" },
  });
}

/**
 * Diagnostic questions this bot asked in the chat after `after`: how long it has probed there
 * without teaching.
 */
export function countBotDiagnosticsSince(
  prisma: PrismaClient,
  scope: BotConceptScope,
  thread: TeachingThread,
  after: Date,
) {
  return prisma.botQuizQuestion.count({
    where: {
      botId: scope.botId,
      purpose: "diagnostic",
      createdAt: { gt: after },
      ...askedIn(thread),
    },
  });
}

/** Whether the learner wrote in the thread after `since`, as when they answered a question there. */
export async function learnerWroteSince(prisma: PrismaClient, threadId: string, since: Date) {
  const written = await prisma.message.findFirst({
    where: { threadId, role: "user", createdAt: { gt: since } },
    select: { id: true },
  });
  return written !== null;
}

/** Whether the bot posted a message in the thread after `since`, as when it replied to an answer. */
export async function botWroteSince(prisma: PrismaClient, threadId: string, since: Date) {
  const written = await prisma.message.findFirst({
    where: { threadId, role: "bot", createdAt: { gt: since } },
    select: { id: true },
  });
  return written !== null;
}

/** Notes that the tutor acknowledged a result the card already recorded. */
export function markBotQuizQuestionRecorded(prisma: PrismaClient, id: string, now = new Date()) {
  return prisma.botQuizQuestion.update({ where: { id }, data: { recordedAt: now } });
}

export interface QuizAnswerOutcome {
  /** For a picked option on a multiple-choice question: shown on the card at once. */
  verdict?: QuizVerdict;
  /** Added to the answer the run resumes with. */
  note?: string;
}

/**
 * Settles the learner's answer to a tutor's question inside the transaction that answers its
 * card. A picked option is judged against the answer key and recorded for spaced review, with no
 * model involved; asking for an explanation first, on the card or in words, leaves the concept
 * untaught and owes an explanation; any other typed answer waits for the tutor's verdict.
 * Undefined when the card is not a tutor's open question.
 */
export async function settleQuizAnswerInTransaction(
  tx: Prisma.TransactionClient,
  input: {
    scope: Omit<BotConceptScope, "userId">;
    runId: string;
    userId: string;
    threadId: string;
    /** The message holding the card. */
    messageId: string;
    askText: string;
    /** The option picked, when the answer was one of the card's options. */
    choice?: { id: string; label: string };
    /** What the learner typed, when they did not pick an option. */
    answer?: string;
    now?: Date;
  },
): Promise<QuizAnswerOutcome | undefined> {
  const now = input.now ?? new Date();
  const question = await tx.botQuizQuestion.findFirst({
    where: { botId: input.scope.botId, runId: input.runId, state: "asked" },
    orderBy: { createdAt: "desc" },
  });
  if (!question || question.question !== input.askText) return undefined;
  const concept = { key: question.conceptKey, label: question.conceptLabel };
  const settle = (state: QuizQuestionState, data: Prisma.BotQuizQuestionUpdateInput = {}) =>
    tx.botQuizQuestion.update({
      where: { id: question.id },
      data: { state, answeredAt: now, askMessageId: input.messageId, ...data },
    });
  const explainFirst = input.choice
    ? input.choice.id === QUIZ_EXPLAIN_FIRST_ACTION_ID
    : asksForExplanation(input.answer ?? "");
  if (explainFirst) {
    await settle("explain");
    await tx.botConcept.updateMany({
      where: { botId: input.scope.botId, userId: input.userId, key: concept.key },
      data: { taughtAt: null },
    });
    await requestBotExplanationInTransaction(tx, {
      spaceId: input.scope.spaceId,
      userId: input.userId,
      botId: input.scope.botId,
      threadId: input.threadId,
      about: question.conceptLabel,
      requestedAt: now,
    });
    return { note: QUIZ_EXPLAIN_FIRST_NOTE };
  }
  if (!input.choice || question.correctOption === null) {
    await settle("answered");
    return {};
  }
  const verdict = {
    correct: input.choice.label.trim() === question.correctOption,
    answer: question.correctOption,
    explanation: question.explanation ?? "",
  };
  const result = verdict.correct ? "correct" : "wrong";
  const { before } = await recordBotConceptAnswer(
    tx,
    { ...input.scope, userId: input.userId },
    concept,
    { result },
    now,
    (await learnerTeaching(tx, input.userId)).timeZone,
  );
  await settle("judged", {
    result,
    feedback: verdict.explanation,
    reviewBefore: storedReview(before),
  });
  return { verdict, note: quizVerdictNote(verdict) };
}

/**
 * Puts a verdict on the question's card, so the learner sees it there whatever the tutor writes.
 * A card still waiting for an answer keeps its buttons until its run stops waiting. Answers the
 * thread event to signal, or undefined when the card is gone (the chat was cleared).
 */
async function showVerdictInTransaction(
  tx: Prisma.TransactionClient,
  question: QuizQuestionRow,
  verdict: QuizVerdict,
  /**
   * The answer the verdict judged, shown in place of a card answer that was not one. Only where
   * that card answer is also the learner's own chat message, so replacing it loses nothing.
   */
  answer?: string,
): Promise<{ threadId: string; seq: number } | undefined> {
  const messages = await tx.message.findMany({
    where: question.askMessageId
      ? { id: question.askMessageId }
      : { runId: question.runId, role: "bot", botId: question.botId },
    select: { id: true, threadId: true, blocks: true },
  });
  for (const message of messages) {
    const changed = changeMessageBlocks(message, (block) =>
      block.kind === "ask" && block.text === question.question && isQuizAsk(block)
        ? {
            ...block,
            quizVerdict: verdict,
            ...(answer && block.status === "answered" && block.answerMessageId ? { answer } : {}),
          }
        : block,
    );
    if (!changed) continue;
    await tx.message.update({ where: { id: message.id }, data: { blocks: changed.stored } });
    const event = await appendEventInTransaction(tx, {
      spaceId: question.spaceId,
      threadId: message.threadId,
      botId: question.botId,
      type: "thread.message.updated",
      payload: { messageId: message.id, role: "bot", blocks: changed.blocks },
    });
    return { threadId: event.threadId, seq: event.seq };
  }
  return undefined;
}

function verdictFor(result: AnswerResult, feedback: string): QuizVerdict {
  return {
    correct: result !== "wrong",
    answer: "",
    explanation: feedback.trim().slice(0, QUIZ_EXPLANATION_MAX_LENGTH),
    ...(result === "helped" ? { helped: true as const } : {}),
  };
}

/**
 * Records the tutor's result for a question that has no verdict yet (a written answer, or one
 * given outside its card) and shows its feedback on the card. A skipped question records nothing
 * on the concept and shows nothing.
 */
export function recordQuizResult(
  prisma: PrismaClient,
  question: QuizQuestionRow,
  input: {
    userId: string;
    result: AnswerResult;
    feedback?: string;
    /** The answer judged, when the learner's answer on the card was not it. */
    answer?: string;
    misconception?: string;
    timeZone: string;
    now: Date;
  },
) {
  return prisma.$transaction(async (tx) => {
    const scope = { spaceId: question.spaceId, botId: question.botId, userId: input.userId };
    const concept = { key: question.conceptKey, label: question.conceptLabel };
    const recorded =
      input.result === "skipped"
        ? undefined
        : await recordBotConceptAnswer(
            tx,
            scope,
            concept,
            {
              result: input.result,
              ...(input.misconception ? { misconception: input.misconception } : {}),
            },
            input.now,
            input.timeZone,
          );
    const settled = await tx.botQuizQuestion.update({
      where: { id: question.id },
      data: {
        ...(question.state === "asked" ? { state: "answered", answeredAt: input.now } : {}),
        result: input.result,
        feedback: input.feedback?.trim() || null,
        recordedAt: input.now,
        ...(recorded ? { reviewBefore: storedReview(recorded.before) } : {}),
      },
    });
    const shown =
      input.result === "skipped" || !input.feedback?.trim()
        ? undefined
        : await showVerdictInTransaction(
            tx,
            settled,
            verdictFor(input.result, input.feedback),
            input.answer?.trim(),
          );
    return { concept: recorded?.concept, shown };
  });
}

/**
 * Records the tutor's result for an answer to a question it asked in plain text, with no card,
 * as an answered question of its own: the gates, a later correction and the record then treat
 * it like one asked on a card.
 */
export function recordOffCardAnswer(
  prisma: PrismaClient,
  scope: BotConceptScope,
  input: {
    runId: string;
    userId: string;
    threadId: string;
    concept: { key: string; label: string };
    result: Exclude<AnswerResult, "skipped">;
    feedback?: string;
    misconception?: string;
    timeZone: string;
    now: Date;
  },
) {
  return prisma.$transaction(async (tx) => {
    const recorded = await recordBotConceptAnswer(
      tx,
      scope,
      input.concept,
      {
        result: input.result,
        ...(input.misconception ? { misconception: input.misconception } : {}),
      },
      input.now,
      input.timeZone,
    );
    await tx.botQuizQuestion.create({
      data: {
        spaceId: scope.spaceId,
        botId: scope.botId,
        userId: input.userId,
        runId: input.runId,
        threadId: input.threadId,
        conceptKey: input.concept.key,
        conceptLabel: input.concept.label,
        question: "",
        state: "answered",
        answeredAt: input.now,
        recordedAt: input.now,
        result: input.result,
        feedback: input.feedback?.trim() || null,
        reviewBefore: storedReview(recorded.before),
      },
    });
    return recorded.concept;
  });
}

/** Why a verdict cannot be corrected, for the tutor. */
export type VerdictCorrectionRefusal = "unchanged" | "later_answer" | "not_recorded";

/**
 * Corrects the recorded result of a judged or recorded question, as when the tutor's answer key
 * was wrong: the concept's review is recomputed from its state before that answer, and the card
 * shows the corrected verdict. Refused once a later answer on the concept was recorded, since
 * recomputing would erase it.
 */
export function correctQuizVerdict(
  prisma: PrismaClient,
  question: QuizQuestionRow,
  input: {
    userId: string;
    result: Exclude<AnswerResult, "skipped">;
    feedback: string;
    timeZone: string;
  },
): Promise<
  | { refused: VerdictCorrectionRefusal }
  | { concept: ConceptReview; shown?: { threadId: string; seq: number } }
> {
  return prisma.$transaction(async (tx) => {
    const before = reviewFromRow(question);
    if (!before || !question.result) return { refused: "not_recorded" as const };
    if (question.result === input.result) return { refused: "unchanged" as const };
    const scope = { spaceId: question.spaceId, botId: question.botId, userId: input.userId };
    const current = await tx.botConcept.findUnique({
      where: {
        botId_userId_key: {
          botId: question.botId,
          userId: input.userId,
          key: question.conceptKey,
        },
      },
    });
    if (!current || current.answerCount !== before.answerCount + 1) {
      return { refused: "later_answer" as const };
    }
    const answeredAt = question.answeredAt ?? question.recordedAt ?? question.createdAt;
    const review = reviewAfterAnswer(before, { result: input.result }, answeredAt, input.timeZone);
    // Keeps the misconception the earlier record noted only when the answer is still not right.
    const corrected = await writeBotConceptReview(tx, scope, question.conceptKey, {
      ...review,
      misconception: input.result === "correct" ? null : review.misconception,
    });
    const settled = await tx.botQuizQuestion.update({
      where: { id: question.id },
      data: { result: input.result, feedback: input.feedback.trim() },
    });
    const shown = await showVerdictInTransaction(tx, settled, {
      ...verdictFor(input.result, input.feedback),
      corrected: true,
    });
    return { concept: conceptReview(corrected), ...(shown ? { shown } : {}) };
  });
}

/** The latest question on a concept with a recorded result, which a correction may change. */
export function latestJudgedQuestion(
  prisma: PrismaClient,
  scope: BotConceptScope,
  conceptKey: string,
  since: Date,
) {
  return prisma.botQuizQuestion.findFirst({
    where: { botId: scope.botId, conceptKey, result: { not: null }, createdAt: { gte: since } },
    orderBy: { createdAt: "desc" },
  });
}
