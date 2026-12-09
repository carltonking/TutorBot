import type { PrismaClient } from "../database/client.js";
import type { AssignmentOwner } from "./assignments.js";

/** What a class update reads and writes; a transaction client in practice. */
export type ClassUpdateDb = Pick<
  PrismaClient,
  | "assignment"
  | "assignmentCourse"
  | "assignmentNotice"
  | "assignmentSync"
  | "bot"
  | "spaceMember"
  | "user"
  | "$executeRaw"
>;

/**
 * Serializes one student's class updates and reminders until the transaction ends, so a retried
 * job and the sync's own update never both report the same change.
 */
export async function lockClassUpdates(
  tx: Pick<PrismaClient, "$executeRaw">,
  owner: AssignmentOwner,
): Promise<void> {
  await tx.$executeRaw`
    SELECT pg_advisory_xact_lock(hashtextextended(${`class-updates:${owner.spaceId}:${owner.userId}`}, 0))`;
}

const NOTICE = {
  dueAt: true,
  status: true,
  score: true,
  change: true,
  changedAt: true,
  remindersDueAt: true,
  remindedLeads: true,
} as const;

const ASSIGNMENT = {
  id: true,
  courseId: true,
  title: true,
  url: true,
  type: true,
  dueAt: true,
  status: true,
  score: true,
  points: true,
  done: true,
  notice: { select: NOTICE },
} as const;

/** The student's bots that may speak for a class: their own, not archived. */
function ownBots(db: Pick<PrismaClient, "bot">, owner: AssignmentOwner) {
  return db.bot.findMany({
    where: { spaceId: owner.spaceId, userId: owner.userId, archivedAt: null },
    select: {
      id: true,
      name: true,
      instructions: true,
      spawnKey: true,
      classUpdates: true,
      thread: { select: { id: true } },
    },
    orderBy: { createdAt: "asc" },
  });
}

/**
 * Who may hear about the student's classes: their bots, their time zone, when the sync started,
 * and whether the Space is theirs alone (every member reads its chats, and the student's
 * assignments are only theirs).
 */
export async function loadClassAudience(db: ClassUpdateDb, owner: AssignmentOwner) {
  // One at a time: inside a transaction they share one connection.
  const bots = await ownBots(db, owner);
  const members = await db.spaceMember.findMany({
    where: { spaceId: owner.spaceId },
    select: { userId: true },
  });
  const sync = await db.assignmentSync.findUnique({
    where: { spaceId_userId: owner },
    select: { startedAt: true },
  });
  const user = await db.user.findUnique({
    where: { id: owner.userId },
    select: { timezone: true },
  });
  return {
    bots,
    private: members.length === 1 && members[0]?.userId === owner.userId,
    syncStartedAt: sync?.startedAt ?? null,
    timezone: user?.timezone ?? null,
  };
}
export type ClassAudience = Awaited<ReturnType<typeof loadClassAudience>>;

/** The student's courses and assignments, each with what they were last told about it. */
export async function loadClassUpdateState(db: ClassUpdateDb, owner: AssignmentOwner) {
  const courses = await db.assignmentCourse.findMany({
    where: owner,
    select: { id: true, name: true, code: true, tutorBotId: true },
    orderBy: { name: "asc" },
  });
  const assignments = await db.assignment.findMany({ where: owner, select: ASSIGNMENT });
  return { courses, assignments, audience: await loadClassAudience(db, owner) };
}
export type ClassUpdateState = Awaited<ReturnType<typeof loadClassUpdateState>>;

/** Makes `botId` the course's tutor, unless another live tutor already is. */
export async function linkCourseTutor(
  db: Pick<PrismaClient, "assignmentCourse">,
  owner: AssignmentOwner,
  courseId: string,
  botId: string,
  replacing: string | null,
): Promise<void> {
  await db.assignmentCourse.updateMany({
    where: { ...owner, id: courseId, tutorBotId: replacing },
    data: { tutorBotId: botId },
  });
}

export interface AssignmentNoticeWrite {
  assignmentId: string;
  dueAt: Date | null;
  status: string;
  score: number | null;
  change?: string;
  changedAt?: Date;
  remindersDueAt?: Date | null;
  remindedLeads?: string[];
}

/** Records what the student now knows about each assignment. */
export async function saveAssignmentNotices(
  db: Pick<PrismaClient, "assignmentNotice">,
  owner: AssignmentOwner,
  notices: readonly AssignmentNoticeWrite[],
): Promise<void> {
  for (const { assignmentId, ...data } of notices) {
    await db.assignmentNotice.upsert({
      where: { assignmentId },
      create: { assignmentId, ...owner, ...data },
      update: data,
    });
  }
}

/** One assignment with its course and notice, for a reminder; null when it is not the owner's. */
export function loadReminderAssignment(
  db: Pick<PrismaClient, "assignment">,
  owner: AssignmentOwner,
  assignmentId: string,
) {
  return db.assignment.findFirst({
    where: { ...owner, id: assignmentId },
    select: {
      ...ASSIGNMENT,
      course: { select: { id: true, name: true, code: true, tutorBotId: true } },
    },
  });
}

/** The course a tutor manages for the student, with its assignments, for the tutor's turn. */
export async function loadTutorClass(
  db: Pick<PrismaClient, "assignmentCourse" | "assignment" | "assignmentSync" | "bot">,
  owner: AssignmentOwner,
  botId: string,
) {
  const course = await db.assignmentCourse.findFirst({
    where: { ...owner, tutorBotId: botId },
    select: { id: true, name: true, code: true, tutorBot: { select: { classUpdates: true } } },
    orderBy: { createdAt: "asc" },
  });
  if (!course) return null;
  const [assignments, sync] = await Promise.all([
    db.assignment.findMany({ where: { ...owner, courseId: course.id }, select: ASSIGNMENT }),
    db.assignmentSync.findUnique({
      where: { spaceId_userId: owner },
      select: { lastSyncedAt: true },
    }),
  ]);
  return { course, assignments, lastSyncedAt: sync?.lastSyncedAt ?? null };
}
