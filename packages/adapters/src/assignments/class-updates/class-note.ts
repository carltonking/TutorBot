import { formatClassNote, hasCourseTutorInstructions, isClassChangeKind } from "@rakazo/core";
import type { AssignmentOwner, PrismaClient } from "@rakazo/db";
import { loadClassAudience, loadTutorClass } from "@rakazo/db";
import { courseTutors } from "./class-updates.js";

/** How far back a tutor's note lists what changed in its class. */
const RECENT_CHANGES_MS = 14 * 86_400_000;

/**
 * The class a course tutor manages, for its turn: open work and recent changes from the student's
 * Dashboard. A tutor not linked to a course yet is linked here when its brief names one, so a
 * tutor created after the last sync knows its class at once. Nothing for any other bot, or for a
 * tutor whose class has not synced.
 */
export async function loadClassNote(
  prisma: PrismaClient,
  owner: AssignmentOwner,
  bot: { id: string; instructions: string | null },
  zone: string,
  now: Date,
): Promise<string | undefined> {
  if (!hasCourseTutorInstructions(bot.instructions ?? undefined)) return undefined;
  let found = await loadTutorClass(prisma, owner, bot.id);
  if (!found) {
    const [courses, audience] = await Promise.all([
      prisma.assignmentCourse.findMany({
        where: owner,
        select: { id: true, name: true, code: true, tutorBotId: true },
      }),
      loadClassAudience(prisma, owner),
    ]);
    if (!courses.length) return undefined;
    const tutors = await courseTutors(prisma, owner, { courses, audience });
    if (![...tutors.values()].includes(bot.id)) return undefined;
    found = await loadTutorClass(prisma, owner, bot.id);
    if (!found) return undefined;
  }
  const since = now.getTime() - RECENT_CHANGES_MS;
  const recent = found.assignments
    .flatMap((assignment) => {
      const { change, changedAt } = assignment.notice ?? {};
      return change && isClassChangeKind(change) && changedAt && changedAt.getTime() >= since
        ? [{ ...assignment, change, changedAt }]
        : [];
    })
    .sort((a, b) => b.changedAt.getTime() - a.changedAt.getTime());
  return formatClassNote({
    course: found.course,
    zone,
    now,
    lastSyncedAt: found.lastSyncedAt,
    assignments: found.assignments,
    recent,
    updatesOn: found.course.tutorBot?.classUpdates ?? true,
  });
}
