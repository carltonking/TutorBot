import type { BackgroundJobPayloads } from "@rakazo/adapter-kit";
import { assignmentReminderJob, missedRemindersJob } from "@rakazo/adapter-kit";
import { COLLEGE_COUNSELOR_SPAWN_KEY } from "@rakazo/contracts";
import {
  inQuietHours,
  isOpenWork,
  isReminderLead,
  missedRemindersText,
  quietHoursEnd,
  reminderStillTimely,
  reminderText,
} from "@rakazo/core";
import type { AssignmentOwner } from "@rakazo/db";
import {
  loadClassAudience,
  loadMissedReminders,
  loadReminderAssignment,
  lockClassUpdates,
  MISSED_REMINDER_PREFIX,
  THREAD_LOCK_TRANSACTION_OPTIONS,
} from "@rakazo/db";
import type { ClassBot, ClassUpdateDeps, PostedNotice } from "./class-notice.js";
import {
  classSpeaker,
  classTimeZone,
  noticeKey,
  postNoticeInTransaction,
  signalNotices,
} from "./class-notice.js";

/**
 * A reminder that runs this long after its time came due late: the queue was not running, as
 * while the app was quit. Unless half its lead is still left, it goes out with the others that
 * came due late, in one catch-up.
 */
export const REMINDER_LATE_MS = 15 * 60_000;
/** How long the catch-up waits for more late reminders, so they go out in one message. */
const MISSED_REMINDERS_GATHER_MS = 60_000;

/**
 * Sends one reminder before an assignment is due, in its class tutor's chat (the Counselor's when
 * no tutor manages the class). Nothing is sent once the work is submitted, graded or marked done,
 * when the date has moved (its own reminder is queued), or twice for one due date and lead: the
 * lead is saved with the message, under the student's lock. A reminder that runs late, or after
 * the work was due, is kept for one catch-up message instead. One that comes due overnight, because
 * the time zone changed, waits for the morning if the work is still due after it.
 */
export async function sendAssignmentReminder(
  deps: ClassUpdateDeps,
  owner: AssignmentOwner,
  payload: BackgroundJobPayloads["assignments.reminder"],
): Promise<void> {
  const now = deps.now?.() ?? new Date();
  const { assignmentId, lead } = payload;
  const dueAt = new Date(payload.dueAt);
  if (!isReminderLead(lead)) return;
  const posted = await deps.prisma.$transaction(async (tx): Promise<PostedNotice[]> => {
    await lockClassUpdates(tx, owner);
    const assignment = await loadReminderAssignment(tx, owner, assignmentId);
    const notice = assignment?.notice;
    if (
      !assignment ||
      !notice ||
      !isOpenWork(assignment) ||
      assignment.dueAt?.getTime() !== dueAt.getTime() ||
      notice.remindersDueAt?.getTime() !== dueAt.getTime() ||
      notice.remindedLeads.includes(lead) ||
      notice.remindedLeads.includes(`${MISSED_REMINDER_PREFIX}${lead}`)
    )
      return [];
    const late =
      payload.at &&
      now.getTime() - Date.parse(payload.at) > REMINDER_LATE_MS &&
      !reminderStillTimely(lead, dueAt, now);
    if (dueAt <= now || late) {
      await tx.assignmentNotice.update({
        where: { assignmentId },
        data: { remindedLeads: { push: `${MISSED_REMINDER_PREFIX}${lead}` } },
      });
      await deps.jobs.enqueueIn(
        tx,
        missedRemindersJob(owner, new Date(now.getTime() + MISSED_REMINDERS_GATHER_MS)),
      );
      return [];
    }
    const audience = await loadClassAudience(tx, owner);
    const zone = classTimeZone(audience);
    if (inQuietHours(now, zone)) {
      const morning = quietHoursEnd(now, zone);
      if (morning < dueAt)
        await deps.jobs.enqueueIn(tx, assignmentReminderJob(assignmentId, lead, dueAt, morning));
      return [];
    }
    await tx.assignmentNotice.update({
      where: { assignmentId },
      data: { remindedLeads: { push: lead } },
    });
    const counselor = audience.bots.find((bot) => bot.spawnKey === COLLEGE_COUNSELOR_SPAWN_KEY);
    const speaker = classSpeaker(audience, assignment.course.tutorBotId, counselor);
    if (!speaker) return [];
    const post = await postNoticeInTransaction(tx, owner, {
      bot: speaker,
      text: reminderText({ ...assignment, dueAt }, assignment.course.name, now, zone),
      key: `assignment-reminder:${assignmentId}:${lead}:${dueAt.toISOString()}`,
    });
    return post ? [post] : [];
  }, THREAD_LOCK_TRANSACTION_OPTIONS);
  await signalNotices(deps, owner, posted);
}

/**
 * The catch-up for reminders that came due late, such as while the app was quit: one message per
 * chat, one line per assignment however many of its reminders were missed. Work since done, or
 * whose due date moved, is dropped; work whose due time has passed is named as past due. Overnight
 * it waits for the morning. Each reminder is then marked sent, under the lock, so a retry sends
 * nothing more.
 */
export async function sendMissedReminders(
  deps: ClassUpdateDeps,
  owner: AssignmentOwner,
): Promise<void> {
  const now = deps.now?.() ?? new Date();
  const posted = await deps.prisma.$transaction(async (tx): Promise<PostedNotice[]> => {
    await lockClassUpdates(tx, owner);
    const audience = await loadClassAudience(tx, owner);
    const zone = classTimeZone(audience);
    if (inQuietHours(now, zone)) {
      await deps.jobs.enqueueIn(tx, missedRemindersJob(owner, quietHoursEnd(now, zone)));
      return [];
    }
    const missed = await loadMissedReminders(tx, owner);
    const counselor = audience.bots.find((bot) => bot.spawnKey === COLLEGE_COUNSELOR_SPAWN_KEY);
    const chats = new Map<
      string,
      { bot: ClassBot; items: Parameters<typeof missedRemindersText>[0][number][]; parts: string[] }
    >();
    for (const assignment of missed) {
      const notice = assignment.notice!;
      await tx.assignmentNotice.update({
        where: { assignmentId: assignment.id },
        data: {
          remindedLeads: notice.remindedLeads.map((lead) =>
            lead.replace(MISSED_REMINDER_PREFIX, ""),
          ),
        },
      });
      const dueAt = assignment.dueAt;
      if (!dueAt || !isOpenWork(assignment) || notice.remindersDueAt?.getTime() !== dueAt.getTime())
        continue;
      const speaker = classSpeaker(audience, assignment.course.tutorBotId, counselor);
      if (!speaker) continue;
      const chat = chats.get(speaker.id) ?? { bot: speaker, items: [], parts: [] };
      chat.items.push({
        title: assignment.title,
        url: assignment.url,
        dueAt,
        ...(speaker.id === counselor?.id ? { courseName: assignment.course.name } : {}),
      });
      chat.parts.push(`${assignment.id}:${dueAt.toISOString()}:${notice.remindedLeads.join(",")}`);
      chats.set(speaker.id, chat);
    }
    const committed: PostedNotice[] = [];
    for (const { bot, items, parts } of chats.values()) {
      const post = await postNoticeInTransaction(tx, owner, {
        bot,
        text: missedRemindersText(items, now, zone),
        key: noticeKey("missed-reminders", parts.sort()),
      });
      if (post) committed.push(post);
    }
    return committed;
  }, THREAD_LOCK_TRANSACTION_OPTIONS);
  await signalNotices(deps, owner, posted);
}
