import type { AnswerResult, ConceptProgress } from "@rakazo/core";
import { reviewAfterAnswer } from "@rakazo/core";
import type { PrismaClient } from "../database/client.js";

export interface BotConceptScope {
  spaceId: string;
  botId: string;
}

/** Concepts a course-progress summary reads; past this the oldest are left out. */
const MAX_LISTED_CONCEPTS = 200;

export function getBotConcept(prisma: PrismaClient, scope: BotConceptScope, key: string) {
  return prisma.botConcept.findUnique({ where: { botId_key: { botId: scope.botId, key } } });
}

function ensureBotConcept(
  prisma: PrismaClient,
  scope: BotConceptScope,
  concept: { key: string; label: string },
) {
  return prisma.botConcept.upsert({
    where: { botId_key: { botId: scope.botId, key: concept.key } },
    create: { spaceId: scope.spaceId, botId: scope.botId, ...concept },
    update: {},
  });
}

/**
 * Counts one diagnostic question on a concept. False, with nothing counted, once `max` have been
 * asked, however many calls race for the last one.
 */
export async function claimBotConceptProbe(
  prisma: PrismaClient,
  scope: BotConceptScope,
  concept: { key: string; label: string },
  max: number,
): Promise<boolean> {
  await ensureBotConcept(prisma, scope, concept);
  const { count } = await prisma.botConcept.updateMany({
    where: { botId: scope.botId, key: concept.key, probeCount: { lt: max } },
    data: { probeCount: { increment: 1 } },
  });
  return count === 1;
}

/** Records a concept as taught by the given run. */
export function markBotConceptTaught(
  prisma: PrismaClient,
  scope: BotConceptScope,
  concept: { key: string; label: string },
  runId: string,
) {
  const fields = { taughtAt: new Date(), taughtRunId: runId };
  return prisma.botConcept.upsert({
    where: { botId_key: { botId: scope.botId, key: concept.key } },
    create: { spaceId: scope.spaceId, botId: scope.botId, ...concept, ...fields },
    update: { label: concept.label, ...fields },
  });
}

/** Marks a question on the concept as asked, so the next one waits until its result is recorded. */
export async function openBotConceptQuestion(
  prisma: PrismaClient,
  scope: BotConceptScope,
  concept: { key: string; label: string },
) {
  await ensureBotConcept(prisma, scope, concept);
  await prisma.botConcept.update({
    where: { botId_key: { botId: scope.botId, key: concept.key } },
    data: { questionOpenAt: new Date() },
  });
}

/** The concept of a question asked since `since` whose result is not recorded yet. */
export function unrecordedBotConceptQuestion(
  prisma: PrismaClient,
  scope: BotConceptScope,
  since: Date,
) {
  return prisma.botConcept.findFirst({
    where: { botId: scope.botId, questionOpenAt: { gte: since } },
    orderBy: { questionOpenAt: "desc" },
    select: { label: true },
  });
}

/**
 * Records how the learner did on one answer and schedules the concept's next review. Recording
 * any answer closes every open question for this bot: the tutor has judged what was answered.
 */
export async function recordBotConceptAnswer(
  prisma: PrismaClient,
  scope: BotConceptScope,
  concept: { key: string; label: string },
  answer: { result: AnswerResult; misconception?: string },
  now = new Date(),
) {
  const { level, dueAt, misconception, answerCount, correctCount, lastPracticedAt } =
    await ensureBotConcept(prisma, scope, concept);
  const review = reviewAfterAnswer(
    { level, dueAt, misconception, answerCount, correctCount, lastPracticedAt },
    answer,
    now,
  );
  const [, updated] = await prisma.$transaction([
    prisma.botConcept.updateMany({
      where: { botId: scope.botId, questionOpenAt: { not: null } },
      data: { questionOpenAt: null },
    }),
    prisma.botConcept.update({
      where: { botId_key: { botId: scope.botId, key: concept.key } },
      data: review,
    }),
  ]);
  return updated;
}

/** This bot's concepts, most recently changed first, for its course-progress summary. */
export function listBotConceptProgress(
  prisma: PrismaClient,
  scope: BotConceptScope,
): Promise<ConceptProgress[]> {
  return prisma.botConcept.findMany({
    where: { botId: scope.botId },
    orderBy: { updatedAt: "desc" },
    take: MAX_LISTED_CONCEPTS,
    select: {
      label: true,
      level: true,
      dueAt: true,
      taughtAt: true,
      answerCount: true,
      misconception: true,
    },
  });
}
