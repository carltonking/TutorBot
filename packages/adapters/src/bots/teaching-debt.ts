import type { QuizQuestionState, TeachingDebt } from "@rakazo/core";
import { openQuestionSince, QUIZ_QUESTION_STATES } from "@rakazo/core";
import type { PrismaClient, TeachingThread } from "@rakazo/db";
import { latestBotQuizQuestion, owedBotExplanation } from "@rakazo/db";

function questionState(state: string): QuizQuestionState {
  return QUIZ_QUESTION_STATES.find((known) => known === state) ?? "asked";
}

/**
 * What a course tutor owes the learner in this chat before it may ask anything new there, read
 * from the record: a verdict on their latest answer, and an explanation they asked for.
 * `answeredAt` is when the latest question was answered, if it was.
 */
export async function loadTeachingDebt(
  prisma: PrismaClient,
  scope: { spaceId: string; botId: string },
  thread: TeachingThread,
  now: Date,
): Promise<TeachingDebt & { answeredAt?: Date }> {
  const since = openQuestionSince(now);
  const [question, explanation] = await Promise.all([
    latestBotQuizQuestion(prisma, scope, thread, since),
    owedBotExplanation(prisma, { botId: scope.botId, threadId: thread.id }, since),
  ]);
  const state = question ? questionState(question.state) : undefined;
  return {
    ...(question && state
      ? {
          latest: {
            concept: question.conceptLabel,
            state,
            settled: state === "judged" || state === "explain" || question.result !== null,
          },
          ...(question.answeredAt ? { answeredAt: question.answeredAt } : {}),
        }
      : {}),
    ...(explanation ? { explanation } : {}),
  };
}
