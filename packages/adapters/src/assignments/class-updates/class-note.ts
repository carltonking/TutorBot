import { isCourseUpdateKind } from "@rakazo/contracts";
import { formatClassNote, hasCourseTutorInstructions, isClassChangeKind } from "@rakazo/core";
import type { AssignmentOwner, PrismaClient } from "@rakazo/db";
import { loadClassAudience, loadTutorClass } from "@rakazo/db";
import { courseTutors } from "./class-updates.js";

/**
 * The class a course tutor manages, for its turn: upcoming work, every change the student was
 * told about and the course's posts, newest first, and overdue work, from the student's Dashboard.
 * A tutor not linked to a course yet is linked here when its brief names one, so a tutor created
 * after the last sync knows its class at once. Nothing for any other bot, or for a tutor whose
 * class has not synced.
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
        select: { id: true, name: true, code: true, tutorBotId: true, tutorManual: true },
      }),
      loadClassAudience(prisma, owner),
    ]);
    if (!courses.length) return undefined;
    const tutors = await courseTutors(prisma, owner, { courses, audience });
    if (![...tutors.values()].includes(bot.id)) return undefined;
    found = await loadTutorClass(prisma, owner, bot.id);
    if (!found) return undefined;
  }
  const recent = found.assignments.flatMap((assignment) => {
    const { change, changedAt } = assignment.notice ?? {};
    return change && isClassChangeKind(change) && changedAt
      ? [{ ...assignment, change, changedAt }]
      : [];
  });
  return formatClassNote({
    course: found.course,
    zone,
    now,
    lastSyncedAt: found.lastSyncedAt,
    assignments: found.assignments.filter((assignment) => assignment.notice?.listed !== false),
    recent,
    posts: found.posts.map((post) => ({
      kind: isCourseUpdateKind(post.kind) ? post.kind : "announcement",
      title: post.title,
      url: post.url,
      at: post.postedAt ?? post.firstSeenAt,
    })),
    updatesOn: found.course.tutorBot?.classUpdates ?? true,
  });
}
