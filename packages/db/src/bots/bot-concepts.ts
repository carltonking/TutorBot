import type { AnswerResult, ConceptProgress, ConceptReview } from "@rakazo/core";
import { reviewAfterAnswer } from "@rakazo/core";
import type { Prisma, PrismaClient } from "../database/client.js";

export interface BotConceptScope {
  spaceId: string;
  botId: string;
  /** The learner whose progress it is: learners sharing a tutor keep their own. */
  userId: string;
}

/** Concepts a course-progress summary reads; past this the oldest are left out. */
const MAX_LISTED_CONCEPTS = 200;

export function getBotConcept(prisma: PrismaClient, scope: BotConceptScope, key: string) {
  return prisma.botConcept.findUnique({
    where: { botId_userId_key: { botId: scope.botId, userId: scope.userId, key } },
  });
}

function ensureBotConcept(
  prisma: Prisma.TransactionClient,
  scope: BotConceptScope,
  concept: { key: string; label: string },
) {
  return prisma.botConcept.upsert({
    where: { botId_userId_key: { botId: scope.botId, userId: scope.userId, key: concept.key } },
    create: { spaceId: scope.spaceId, botId: scope.botId, userId: scope.userId, ...concept },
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
    where: { botId: scope.botId, userId: scope.userId, key: concept.key, probeCount: { lt: max } },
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
    where: { botId_userId_key: { botId: scope.botId, userId: scope.userId, key: concept.key } },
    create: {
      spaceId: scope.spaceId,
      botId: scope.botId,
      userId: scope.userId,
      ...concept,
      ...fields,
    },
    update: { label: concept.label, ...fields },
  });
}

/** The review fields of a stored concept. */
export function conceptReview(row: ConceptReview): ConceptReview {
  const { level, dueAt, misconception, answerCount, correctCount, lastPracticedAt } = row;
  return { level, dueAt, misconception, answerCount, correctCount, lastPracticedAt };
}

/**
 * Records how the learner did on one answer and schedules the concept's next review, counting
 * days in the learner's time zone. Answers the concept and its review state before the answer.
 */
export async function recordBotConceptAnswer(
  db: Prisma.TransactionClient,
  scope: BotConceptScope,
  concept: { key: string; label: string },
  answer: { result: AnswerResult; misconception?: string },
  now = new Date(),
  timeZone = "UTC",
) {
  const before = conceptReview(await ensureBotConcept(db, scope, concept));
  const recorded = await db.botConcept.update({
    where: { botId_userId_key: { botId: scope.botId, userId: scope.userId, key: concept.key } },
    data: reviewAfterAnswer(before, answer, now, timeZone),
  });
  return { concept: recorded, before };
}

/** Replaces a concept's review state, as a corrected verdict recomputes it. */
export function writeBotConceptReview(
  db: Prisma.TransactionClient,
  scope: BotConceptScope,
  key: string,
  review: ConceptReview,
) {
  return db.botConcept.update({
    where: { botId_userId_key: { botId: scope.botId, userId: scope.userId, key } },
    data: review,
  });
}

/** This bot's concept keys and labels, to catch a concept renamed by a variant spelling. */
export function listBotConceptKeys(prisma: PrismaClient, scope: BotConceptScope) {
  return prisma.botConcept.findMany({
    where: { botId: scope.botId, userId: scope.userId },
    orderBy: { updatedAt: "desc" },
    take: MAX_LISTED_CONCEPTS,
    select: { key: true, label: true },
  });
}

/** When this bot last recorded teaching anything, which ends a run of diagnostic questions. */
export async function lastTaughtAt(prisma: PrismaClient, scope: BotConceptScope) {
  const latest = await prisma.botConcept.findFirst({
    where: { botId: scope.botId, userId: scope.userId, taughtAt: { not: null } },
    orderBy: { taughtAt: "desc" },
    select: { taughtAt: true },
  });
  return latest?.taughtAt ?? null;
}

/** The learner's time zone and whether they asked to be taught before any question. */
export async function learnerTeaching(db: Prisma.TransactionClient, userId: string) {
  const user = await db.user.findUnique({
    where: { id: userId },
    select: { timezone: true, teachFirst: true },
  });
  return { timeZone: user?.timezone ?? "UTC", teachFirst: user?.teachFirst ?? false };
}

/** Saves the learner's wish to be taught a concept before any question on it. */
export function setLearnerTeachFirst(prisma: PrismaClient, userId: string, teachFirst: boolean) {
  return prisma.user.update({ where: { id: userId }, data: { teachFirst }, select: { id: true } });
}

/** This bot's concepts, most recently changed first, for its course-progress summary. */
export function listBotConceptProgress(
  prisma: PrismaClient,
  scope: BotConceptScope,
): Promise<ConceptProgress[]> {
  return prisma.botConcept.findMany({
    where: { botId: scope.botId, userId: scope.userId },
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
