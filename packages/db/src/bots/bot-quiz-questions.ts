import { QUIZ_EXPLAIN_FIRST_ACTION_ID } from "@rakazo/contracts";
import type { QuizQuestionState } from "@rakazo/core";
import { QUIZ_EXPLAIN_FIRST_NOTE, quizVerdictNote } from "@rakazo/core";
import type { Prisma, PrismaClient } from "../database/client.js";
import type { BotConceptScope } from "./bot-concepts.js";
import { recordBotConceptAnswer } from "./bot-concepts.js";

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
      runId: question.runId,
      conceptKey: question.concept.key,
      conceptLabel: question.concept.label,
      question: question.question,
      correctOption: question.correctOption?.trim() ?? null,
      explanation: question.explanation?.trim() ?? null,
    },
  });
}

/** The bot's latest question asked since `since`, which the next one waits on. */
export function latestBotQuizQuestion(prisma: PrismaClient, scope: BotConceptScope, since: Date) {
  return prisma.botQuizQuestion.findFirst({
    where: { botId: scope.botId, createdAt: { gte: since } },
    orderBy: { createdAt: "desc" },
  });
}

/** Notes that the tutor recorded a result for the question. */
export function markBotQuizQuestionRecorded(prisma: PrismaClient, id: string, now = new Date()) {
  return prisma.botQuizQuestion.update({ where: { id }, data: { recordedAt: now } });
}

export interface QuizAnswerOutcome {
  /** For a picked option on a multiple-choice question: shown on the card at once. */
  verdict?: { correct: boolean; answer: string; explanation: string };
  /** Added to the answer the run resumes with. */
  note?: string;
}

/**
 * Settles the learner's answer to a tutor's question inside the transaction that answers its
 * card. A picked option is judged against the answer key and recorded for spaced review, with no
 * model involved; asking for an explanation first leaves the concept untaught; a typed answer
 * waits for the tutor to judge it. Undefined when the card is not a tutor's open question.
 */
export async function settleQuizAnswerInTransaction(
  tx: Prisma.TransactionClient,
  input: {
    scope: BotConceptScope;
    runId: string;
    askText: string;
    /** The option picked, when the answer was one of the card's options. */
    choice?: { id: string; label: string };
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
  const settle = (state: QuizQuestionState) =>
    tx.botQuizQuestion.update({ where: { id: question.id }, data: { state, answeredAt: now } });
  if (input.choice?.id === QUIZ_EXPLAIN_FIRST_ACTION_ID) {
    await settle("explain");
    await tx.botConcept.updateMany({
      where: { botId: input.scope.botId, key: concept.key },
      data: { taughtAt: null },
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
  await settle("judged");
  await recordBotConceptAnswer(
    tx,
    input.scope,
    concept,
    { result: verdict.correct ? "correct" : "wrong" },
    now,
  );
  return { verdict, note: quizVerdictNote(verdict) };
}
