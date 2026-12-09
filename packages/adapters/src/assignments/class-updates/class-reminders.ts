import type { BackgroundJobPayloads } from "@rakazo/adapter-kit";
import { assignmentReminderJob } from "@rakazo/adapter-kit";
import { COLLEGE_COUNSELOR_SPAWN_KEY } from "@rakazo/contracts";
import {
  inQuietHours,
  isOpenWork,
  isReminderLead,
  quietHoursEnd,
  reminderText,
} from "@rakazo/core";
import type { AssignmentOwner } from "@rakazo/db";
import {
  loadClassAudience,
  loadReminderAssignment,
  lockClassUpdates,
  THREAD_LOCK_TRANSACTION_OPTIONS,
} from "@rakazo/db";
import type { ClassUpdateDeps, PostedNotice } from "./class-notice.js";
import {
  classSpeaker,
  classTimeZone,
  postNoticeInTransaction,
  signalNotices,
} from "./class-notice.js";

/**
 * Sends one reminder before an assignment is due, in its class tutor's chat (the Counselor's when
 * no tutor manages the class). Nothing is sent once the work is submitted, graded or marked done,
 * when the date has moved (its own reminder is queued), or twice for one due date and lead: the
 * lead is saved with the message, under the student's lock. A reminder that comes due overnight,
 * because the queue was late or the time zone changed, waits for the morning if the work is still
 * due after it.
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
      dueAt <= now
    )
      return [];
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
