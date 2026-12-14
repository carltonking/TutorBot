import { conceptKey } from "@rakazo/core";
import type { PrismaClient } from "@rakazo/db";
import { askBotQuizQuestion, markBotConceptTaught } from "@rakazo/db";
import type { SeededQuiz } from "./cases.js";

const SEEDED_RUN_ID = "eval-seeded-quiz-run";

/**
 * Records the question the thread's last bot message asked as a course tutor's quiz on a taught
 * concept, as the quiz tool and its card record it, so the teaching gates run on the next turn.
 */
export async function seedQuizAsked(
  prisma: PrismaClient,
  input: { botId: string; spaceId: string; userId: string; threadId: string; quiz: SeededQuiz },
) {
  const { quiz } = input;
  const scope = { spaceId: input.spaceId, botId: input.botId, userId: input.userId };
  const concept = { key: conceptKey(quiz.concept), label: quiz.concept };
  await markBotConceptTaught(prisma, scope, concept, SEEDED_RUN_ID);
  const card = await prisma.message.findFirst({
    where: { threadId: input.threadId, role: "bot" },
    orderBy: { seq: "desc" },
    select: { id: true },
  });
  const asked = await askBotQuizQuestion(prisma, scope, {
    runId: SEEDED_RUN_ID,
    userId: input.userId,
    threadId: input.threadId,
    purpose: "practice",
    concept,
    question: quiz.question,
    ...(quiz.correctOption ? { correctOption: quiz.correctOption } : {}),
    ...(quiz.explanation ? { explanation: quiz.explanation } : {}),
  });
  await prisma.botQuizQuestion.update({
    where: { id: asked.id },
    data: {
      askMessageId: card?.id ?? null,
      ...(quiz.state === "judged"
        ? {
            state: "judged",
            answeredAt: new Date(),
            result: quiz.correct ? "correct" : "wrong",
            feedback: quiz.explanation ?? null,
          }
        : {}),
    },
  });
}
