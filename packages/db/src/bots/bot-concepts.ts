import type { PrismaClient } from "../database/client.js";

export interface BotConceptScope {
  spaceId: string;
  botId: string;
}

export function getBotConcept(prisma: PrismaClient, scope: BotConceptScope, key: string) {
  return prisma.botConcept.findUnique({ where: { botId_key: { botId: scope.botId, key } } });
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
  await prisma.botConcept.upsert({
    where: { botId_key: { botId: scope.botId, key: concept.key } },
    create: { spaceId: scope.spaceId, botId: scope.botId, ...concept },
    update: {},
  });
  const { count } = await prisma.botConcept.updateMany({
    where: { botId: scope.botId, key: concept.key, probeCount: { lt: max } },
    data: { probeCount: { increment: 1 } },
  });
  return count === 1;
}

/** Records a concept as taught, with the run that taught it and where its text began after. */
export function markBotConceptTaught(
  prisma: PrismaClient,
  scope: BotConceptScope,
  concept: { key: string; label: string },
  taught: { runId: string; textStart: number },
) {
  const fields = {
    taughtAt: new Date(),
    taughtRunId: taught.runId,
    taughtTextStart: taught.textStart,
  };
  return prisma.botConcept.upsert({
    where: { botId_key: { botId: scope.botId, key: concept.key } },
    create: { spaceId: scope.spaceId, botId: scope.botId, ...concept, ...fields },
    update: { label: concept.label, ...fields },
  });
}

/** The concept this bot taught last, whose lesson the next one is judged after. */
export function lastTaughtBotConcept(prisma: PrismaClient, scope: BotConceptScope) {
  return prisma.botConcept.findFirst({
    where: { botId: scope.botId, taughtAt: { not: null } },
    orderBy: { taughtAt: "desc" },
  });
}
