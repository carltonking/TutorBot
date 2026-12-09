import { createHash } from "node:crypto";
import type { JobPublisher, NotificationProvider } from "@rakazo/adapter-kit";
import { isValidTimeZone } from "@rakazo/contracts";
import { hasCourseTutorInstructions } from "@rakazo/core";
import type {
  AssignmentOwner,
  ClassAudience,
  Prisma,
  PrismaClient,
  ThreadEvents,
} from "@rakazo/db";
import { appendEventInTransaction, createThreadMessageInTransaction } from "@rakazo/db";
import { bestEffort } from "@rakazo/logging";
import { notifyBotNotice } from "../../runs/lifecycle/run-notifications.js";

/** What class updates and reminders need: the database, the queue, and the live stream. */
export interface ClassUpdateDeps {
  prisma: PrismaClient;
  jobs: JobPublisher;
  events: ThreadEvents;
  notifications?: NotificationProvider;
  now?: () => Date;
}

export type ClassBot = ClassAudience["bots"][number];

/** A notice committed in a chat, for the signals that follow the commit. */
export interface PostedNotice {
  botId: string;
  threadId: string;
  seq: number;
  text: string;
}

export function classTimeZone(audience: Pick<ClassAudience, "timezone">): string {
  return audience.timezone && isValidTimeZone(audience.timezone) ? audience.timezone : "UTC";
}

/**
 * The bot that speaks for a course: its tutor, else the Counselor. Nobody speaks when the Space
 * is shared (every member reads the chat) or the speaker's class updates are off.
 */
export function classSpeaker(
  audience: ClassAudience,
  tutorBotId: string | null,
  counselor: ClassBot | undefined,
): ClassBot | undefined {
  const tutor = tutorBotId
    ? audience.bots.find(
        (bot) => bot.id === tutorBotId && hasCourseTutorInstructions(bot.instructions),
      )
    : undefined;
  const speaker = tutor ?? counselor;
  return audience.private && speaker?.classUpdates && speaker.thread ? speaker : undefined;
}

/** A short digest of the parts that make a notice what it is, for its natural key. */
export function noticeKey(prefix: string, parts: readonly string[]): string {
  return `${prefix}:${createHash("sha256").update(parts.join("\n")).digest("hex").slice(0, 32)}`;
}

/**
 * Posts the bot's message in its chat as part of the caller's transaction, once per key: a
 * retried job or a repeated sync finds the message already there and posts nothing.
 */
export async function postNoticeInTransaction(
  tx: Prisma.TransactionClient,
  owner: AssignmentOwner,
  input: { bot: ClassBot; text: string; key: string },
): Promise<PostedNotice | undefined> {
  const threadId = input.bot.thread?.id;
  if (!threadId) return undefined;
  const existing = await tx.message.findUnique({
    where: { threadId_clientNonce: { threadId, clientNonce: input.key } },
    select: { id: true },
  });
  if (existing) return undefined;
  const blocks = [{ kind: "text" as const, text: input.text }];
  const message = await createThreadMessageInTransaction(tx, {
    threadId,
    botId: input.bot.id,
    role: "bot",
    blocks,
    clientNonce: input.key,
  });
  const event = await appendEventInTransaction(tx, {
    spaceId: owner.spaceId,
    threadId,
    botId: input.bot.id,
    type: "thread.message.created",
    payload: { messageId: message.id, role: "bot", blocks },
  });
  return { botId: input.bot.id, threadId, seq: event.seq, text: input.text };
}

/** After the commit: open chats read the new message, and the student hears of it. */
export async function signalNotices(
  deps: ClassUpdateDeps,
  owner: AssignmentOwner,
  posted: readonly PostedNotice[],
): Promise<void> {
  for (const notice of posted) {
    await deps.events.notify(notice.threadId, notice.seq);
    // The message and its unread mark are saved; only the banner is lost if this fails.
    await bestEffort("class update notification", notifyBotNotice(deps, { ...owner, ...notice }));
  }
}
