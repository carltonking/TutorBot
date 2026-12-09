import { REMINDER_LEADS } from "@rakazo/core";
import type { PrismaClient } from "../database/client.js";
import { JsonColumnMismatchError, reportJsonColumnOnce } from "../database/json-column.js";
import { storedAssignmentSyncSites } from "./assignment-sync-sites.js";
import type { AssignmentOwner } from "./assignments.js";

/** What a class update reads and writes; a transaction client in practice. */
export type ClassUpdateDb = Pick<
  PrismaClient,
  | "assignment"
  | "assignmentCourse"
  | "assignmentNotice"
  | "assignmentSync"
  | "courseUpdate"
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
  title: true,
  unlistedAt: true,
  listed: true,
} as const;

const ASSIGNMENT = {
  id: true,
  courseId: true,
  platform: true,
  title: true,
  url: true,
  type: true,
  dueAt: true,
  status: true,
  score: true,
  points: true,
  done: true,
  lastSeenAt: true,
  notice: { select: NOTICE },
} as const;

const COURSE_UPDATE = {
  id: true,
  courseId: true,
  kind: true,
  title: true,
  url: true,
  postedAt: true,
  fingerprint: true,
  firstSeenAt: true,
  toldAt: true,
  toldFingerprint: true,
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

/**
 * The last finished sync, for telling work gone from a list apart from a site never read: when it
 * started and the platforms it read since. Nothing while a sync is still running or none read.
 */
async function finishedSyncReads(db: ClassUpdateDb, owner: AssignmentOwner) {
  const row = await db.assignmentSync.findUnique({
    where: { spaceId_userId: owner },
    select: { id: true, state: true, startedAt: true, sites: true },
  });
  if (!row?.startedAt || (row.state !== "done" && row.state !== "partial")) return null;
  try {
    const startedAt = row.startedAt;
    const platforms = storedAssignmentSyncSites(row)
      .filter(
        (site) =>
          site.lastSyncedAt !== null && Date.parse(site.lastSyncedAt) >= startedAt.getTime(),
      )
      .map((site) => site.platform);
    return { startedAt, platforms: new Set(platforms) };
  } catch (error) {
    if (!(error instanceof JsonColumnMismatchError)) throw error;
    reportJsonColumnOnce("Sync sites unreadable; no work is reported removed", error.row);
    return null;
  }
}

/** The student's courses, assignments and course posts, each with what they were last told. */
export async function loadClassUpdateState(db: ClassUpdateDb, owner: AssignmentOwner) {
  const courses = await db.assignmentCourse.findMany({
    where: owner,
    select: { id: true, name: true, code: true, tutorBotId: true, tutorManual: true },
    orderBy: { name: "asc" },
  });
  const assignments = await db.assignment.findMany({ where: owner, select: ASSIGNMENT });
  const updates = await db.courseUpdate.findMany({ where: owner, select: COURSE_UPDATE });
  const lastSync = await finishedSyncReads(db, owner);
  return {
    courses,
    assignments,
    updates,
    lastSync,
    audience: await loadClassAudience(db, owner),
  };
}
export type ClassUpdateState = Awaited<ReturnType<typeof loadClassUpdateState>>;

/**
 * Makes `botId` the course's tutor, unless another live tutor already is or the student chose
 * the course's tutor themselves.
 */
export async function linkCourseTutor(
  db: Pick<PrismaClient, "assignmentCourse">,
  owner: AssignmentOwner,
  courseId: string,
  botId: string,
  replacing: string | null,
): Promise<void> {
  await db.assignmentCourse.updateMany({
    where: { ...owner, id: courseId, tutorBotId: replacing, tutorManual: false },
    data: { tutorBotId: botId },
  });
}

/**
 * The student's own choice of tutor for a course, or null for none so the Counselor speaks for
 * it. False when the course is not theirs.
 */
export async function chooseCourseTutor(
  db: Pick<PrismaClient, "assignmentCourse">,
  owner: AssignmentOwner,
  courseId: string,
  botId: string | null,
): Promise<boolean> {
  const { count } = await db.assignmentCourse.updateMany({
    where: { ...owner, id: courseId },
    data: { tutorBotId: botId, tutorManual: true },
  });
  return count > 0;
}

export interface AssignmentNoticeWrite {
  assignmentId: string;
  dueAt: Date | null;
  status: string;
  score: number | null;
  title?: string | null;
  listed?: boolean;
  unlistedAt?: Date | null;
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

/** The course posts the student has now heard of, each as the version they heard. */
export async function markCourseUpdatesTold(
  db: Pick<PrismaClient, "courseUpdate">,
  owner: AssignmentOwner,
  told: readonly { id: string; fingerprint: string | null }[],
  now: Date,
): Promise<void> {
  for (const { id, fingerprint } of told) {
    await db.courseUpdate.updateMany({
      where: { ...owner, id },
      data: { toldAt: now, toldFingerprint: fingerprint },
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

/**
 * How a reminder that came due late is kept until the catch-up sends it: its lead with this
 * prefix in `remindedLeads`, so it is never sent on its own as well.
 */
export const MISSED_REMINDER_PREFIX = "missed:";
const MISSED_REMINDER_MARKS = REMINDER_LEADS.map(({ key }) => `${MISSED_REMINDER_PREFIX}${key}`);

/** Reminders that came due late and wait for the student's catch-up message. */
export function loadMissedReminders(db: Pick<PrismaClient, "assignment">, owner: AssignmentOwner) {
  return db.assignment.findMany({
    where: { ...owner, notice: { remindedLeads: { hasSome: MISSED_REMINDER_MARKS } } },
    select: {
      ...ASSIGNMENT,
      course: { select: { id: true, name: true, code: true, tutorBotId: true } },
    },
  });
}

/** The course a tutor manages for the student, with its assignments and posts, for its turn. */
export async function loadTutorClass(
  db: Pick<
    PrismaClient,
    "assignmentCourse" | "assignment" | "assignmentSync" | "bot" | "courseUpdate"
  >,
  owner: AssignmentOwner,
  botId: string,
) {
  const course = await db.assignmentCourse.findFirst({
    where: { ...owner, tutorBotId: botId },
    select: { id: true, name: true, code: true, tutorBot: { select: { classUpdates: true } } },
    orderBy: { createdAt: "asc" },
  });
  if (!course) return null;
  const [assignments, posts, sync] = await Promise.all([
    db.assignment.findMany({ where: { ...owner, courseId: course.id }, select: ASSIGNMENT }),
    db.courseUpdate.findMany({
      where: { ...owner, courseId: course.id },
      select: COURSE_UPDATE,
      orderBy: { firstSeenAt: "desc" },
      take: 20,
    }),
    db.assignmentSync.findUnique({
      where: { spaceId_userId: owner },
      select: { lastSyncedAt: true },
    }),
  ]);
  return { course, assignments, posts, lastSyncedAt: sync?.lastSyncedAt ?? null };
}
