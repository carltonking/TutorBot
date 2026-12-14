import { hasCourseTutorInstructions } from "@rakazo/core";
import type { Prisma, PrismaClient } from "../database/client.js";
import { storedMessageBlocks } from "../threads/message-blocks.js";

/** Messages read after a request to find the tutor's reply; it follows within a few. */
const REPLY_LOOKBACK_MESSAGES = 20;

/** Records that the tutor owes the learner an explanation before it asks anything new. */
export function requestBotExplanationInTransaction(
  tx: Prisma.TransactionClient,
  request: {
    spaceId: string;
    userId: string;
    botId: string;
    threadId: string;
    about?: string | null;
    requestedAt?: Date;
  },
) {
  return tx.botExplanationRequest.create({
    data: {
      spaceId: request.spaceId,
      userId: request.userId,
      botId: request.botId,
      threadId: request.threadId,
      about: request.about?.trim().slice(0, 200) || null,
      ...(request.requestedAt ? { requestedAt: request.requestedAt } : {}),
    },
  });
}

/** "Explain this" on a course tutor's message; other bots have no gate to hold. */
export async function requestTutorExplanationInTransaction(
  tx: Prisma.TransactionClient,
  request: { spaceId: string; userId: string; botId: string; threadId: string },
): Promise<boolean> {
  const bot = await tx.bot.findFirst({
    where: { id: request.botId, spaceId: request.spaceId },
    select: { instructions: true },
  });
  if (!hasCourseTutorInstructions(bot?.instructions)) return false;
  await requestBotExplanationInTransaction(tx, request);
  return true;
}

/**
 * Whether the tutor has written to the learner since `since` and the learner has written back
 * after it: an explanation they asked for was given and they confirmed it or moved on.
 */
async function explainedAndAnswered(
  prisma: PrismaClient,
  request: { botId: string; threadId: string; requestedAt: Date },
): Promise<boolean> {
  const replies = await prisma.message.findMany({
    where: {
      threadId: request.threadId,
      role: "bot",
      botId: request.botId,
      createdAt: { gt: request.requestedAt },
    },
    orderBy: { seq: "asc" },
    take: REPLY_LOOKBACK_MESSAGES,
    select: { id: true, seq: true, blocks: true },
  });
  const reply = replies.find((row) =>
    storedMessageBlocks(row).some((block) => block.kind === "text" && block.text.trim()),
  );
  if (!reply) return false;
  const answer = await prisma.message.findFirst({
    where: { threadId: request.threadId, role: "user", seq: { gt: reply.seq } },
    select: { id: true },
  });
  return Boolean(answer);
}

/**
 * The explanation this bot still owes in the chat, asked for since `since`, or undefined. A
 * request is met once the tutor has replied there with text and the learner has written after
 * that reply; it is then marked resolved.
 */
export async function owedBotExplanation(
  prisma: PrismaClient,
  chat: { botId: string; threadId: string },
  since: Date,
): Promise<{ about: string | null } | undefined> {
  const where = { botId: chat.botId, threadId: chat.threadId, resolvedAt: null };
  const open = await prisma.botExplanationRequest.findFirst({
    where: { ...where, requestedAt: { gte: since } },
    orderBy: { requestedAt: "desc" },
  });
  if (!open) return undefined;
  if (!(await explainedAndAnswered(prisma, open))) return { about: open.about };
  await prisma.botExplanationRequest.updateMany({
    where: { ...where, requestedAt: { lte: open.requestedAt } },
    data: { resolvedAt: new Date() },
  });
  return undefined;
}
