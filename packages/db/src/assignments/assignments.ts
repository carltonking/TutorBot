import type { AssignmentReading } from "@rakazo/core";
import { assignmentCourseKey, assignmentSourceKey } from "@rakazo/core";
import type { Prisma, PrismaClient } from "../database/client.js";
import { isUniqueViolation } from "../database/prisma-errors.js";

/** Whose dashboard: a student in one Space. Every read and write is limited to it. */
export interface AssignmentOwner {
  spaceId: string;
  userId: string;
}

type AssignmentDb = Pick<PrismaClient, "assignment" | "assignmentCourse">;

/** What one save did, for the bot's report. */
export interface AssignmentSaveResult {
  added: number;
  updated: number;
}

/**
 * The fields a sync writes on an assignment it has seen before: only what the platform shows.
 * The student's own fields (minutes, priority, notes) are never here, so a sync can't change them.
 * A field the reading leaves out keeps its value, so a page that shows less (a list without
 * scores, say) never erases what a fuller page read earlier.
 */
export function assignmentSyncUpdate(
  reading: AssignmentReading,
  courseId: string,
  now: Date,
): Prisma.AssignmentUncheckedUpdateInput {
  return {
    courseId,
    title: reading.title,
    ...(reading.type ? { type: reading.type } : {}),
    ...(reading.externalId ? { externalId: reading.externalId } : {}),
    ...(reading.dueAt ? { dueAt: new Date(reading.dueAt) } : {}),
    // "unknown" is the page not saying, not the work going back to undone.
    ...(reading.status !== "unknown" ? { status: reading.status } : {}),
    ...(reading.score !== undefined ? { score: reading.score } : {}),
    ...(reading.points !== undefined ? { points: reading.points } : {}),
    ...(reading.url ? { url: reading.url } : {}),
    lastSeenAt: now,
    lastSyncedAt: now,
  };
}

/** A new assignment as a sync first saves it; the student's fields start at their defaults. */
export function assignmentSyncCreate(
  owner: AssignmentOwner,
  reading: AssignmentReading,
  courseId: string,
  now: Date,
): Prisma.AssignmentUncheckedCreateInput {
  return {
    spaceId: owner.spaceId,
    userId: owner.userId,
    courseId,
    platform: reading.platform,
    sourceKey: assignmentSourceKey(reading),
    externalId: reading.externalId ?? null,
    title: reading.title,
    type: reading.type ?? "other",
    dueAt: reading.dueAt ? new Date(reading.dueAt) : null,
    status: reading.status,
    score: reading.score ?? null,
    points: reading.points ?? null,
    url: reading.url ?? null,
    firstSeenAt: now,
    lastSeenAt: now,
    lastSyncedAt: now,
  };
}

/**
 * Runs an upsert, and runs it once more if another sync inserted the same row first. Prisma's
 * upsert looks for the row and then inserts it, so two syncs of the same page at once (the
 * routine and Sync now, or two save_assignments calls) can both miss the row and both insert:
 * the second insert hits the unique key and would fail the whole save. On the retry the row is
 * there, so the upsert takes its update path, which is what that sync meant to do.
 */
async function upsertRacingSyncs<T>(upsert: () => Promise<T>): Promise<T> {
  try {
    return await upsert();
  } catch (error) {
    if (!isUniqueViolation(error)) throw error;
    return upsert();
  }
}

/**
 * Saves what a sync read. Each assignment is upserted on (Space, student, platform, source key),
 * so saving the same page twice changes nothing new. Assignments the readings leave out are kept:
 * a sync that only reached some pages must never wipe the rest.
 */
export async function saveAssignmentReadings(
  prisma: AssignmentDb,
  owner: AssignmentOwner,
  readings: readonly AssignmentReading[],
  now: Date = new Date(),
): Promise<AssignmentSaveResult> {
  const courseIds = new Map<string, string>();
  let added = 0;
  let updated = 0;
  for (const reading of readings) {
    const key = assignmentCourseKey(reading);
    let courseId = courseIds.get(key);
    if (!courseId) {
      const course = await upsertRacingSyncs(() =>
        prisma.assignmentCourse.upsert({
          where: { spaceId_userId_key: { ...owner, key } },
          create: {
            ...owner,
            key,
            name: reading.courseName,
            code: reading.courseCode ?? null,
            term: reading.term ?? null,
          },
          // The first name seen stays; a code or term is filled in once some platform shows it.
          update: {
            ...(reading.courseCode ? { code: reading.courseCode } : {}),
            ...(reading.term ? { term: reading.term } : {}),
          },
          select: { id: true },
        }),
      );
      courseId = course.id;
      courseIds.set(key, courseId);
    }
    const sourceKey = assignmentSourceKey(reading);
    const where = {
      spaceId_userId_platform_sourceKey: { ...owner, platform: reading.platform, sourceKey },
    };
    const existing = await prisma.assignment.findUnique({ where, select: { id: true } });
    await upsertRacingSyncs(() =>
      prisma.assignment.upsert({
        where,
        create: assignmentSyncCreate(owner, reading, courseId, now),
        update: assignmentSyncUpdate(reading, courseId, now),
      }),
    );
    if (existing) updated++;
    else added++;
  }
  return { added, updated };
}

/** The student's courses and assignments, soonest due first. */
export async function listAssignments(prisma: AssignmentDb, owner: AssignmentOwner) {
  const [courses, assignments] = await Promise.all([
    prisma.assignmentCourse.findMany({ where: owner, orderBy: { name: "asc" } }),
    prisma.assignment.findMany({
      where: owner,
      orderBy: [{ dueAt: { sort: "asc", nulls: "last" } }, { title: "asc" }],
    }),
  ]);
  return { courses, assignments };
}

/** The fields the student edits. Undefined leaves a field as it is. */
export interface AssignmentStudentFields {
  estimatedMinutes?: number | null;
  priority?: string;
  notes?: string;
}

/** Saves the student's own fields on one of their assignments; null when it isn't theirs. */
export async function updateAssignmentStudentFields(
  prisma: Pick<PrismaClient, "assignment">,
  owner: AssignmentOwner,
  assignmentId: string,
  fields: AssignmentStudentFields,
) {
  const { count } = await prisma.assignment.updateMany({
    where: { id: assignmentId, ...owner },
    data: {
      ...(fields.estimatedMinutes !== undefined
        ? { estimatedMinutes: fields.estimatedMinutes }
        : {}),
      ...(fields.priority !== undefined ? { priority: fields.priority } : {}),
      ...(fields.notes !== undefined ? { notes: fields.notes } : {}),
    },
  });
  if (count === 0) return null;
  return prisma.assignment.findFirst({ where: { id: assignmentId, ...owner } });
}

/** The student's sync row, or null before any sync. */
export function getAssignmentSync(
  prisma: Pick<PrismaClient, "assignmentSync">,
  owner: AssignmentOwner,
) {
  return prisma.assignmentSync.findUnique({ where: { spaceId_userId: owner } });
}

/** A sync has started in this run. */
export function startAssignmentSync(
  prisma: Pick<PrismaClient, "assignmentSync">,
  owner: AssignmentOwner,
  runId: string | null,
  now: Date = new Date(),
) {
  const data = { state: "running", reason: null, runId, startedAt: now, finishedAt: null };
  return prisma.assignmentSync.upsert({
    where: { spaceId_userId: owner },
    create: { ...owner, ...data },
    update: data,
  });
}

/**
 * Starts a sync for the student unless one is already running, deciding under a lock so two
 * "Sync now" presses at the same moment (a double click, two open tabs) start one sync, not two
 * Counselor runs. `isRunning` reads the current sync inside the lock; when nothing is running,
 * the row is marked running (with no run yet) before the lock is released, so the press that
 * waited on the lock sees it running. Returns whether this call started the sync.
 */
export async function claimAssignmentSync<Tx extends Pick<PrismaClient, "assignmentSync">>(
  prisma: { $transaction<T>(work: (tx: Tx) => Promise<T>): Promise<T> },
  owner: AssignmentOwner,
  isRunning: (tx: Tx) => Promise<boolean>,
  now: Date = new Date(),
): Promise<boolean> {
  return prisma.$transaction(async (tx) => {
    // Held until this transaction ends; only this student's syncs wait on it.
    await (tx as unknown as Pick<PrismaClient, "$executeRaw">).$executeRaw`
      SELECT pg_advisory_xact_lock(hashtextextended(${`assignment-sync:${owner.spaceId}:${owner.userId}`}, 0))`;
    if (await isRunning(tx)) return false;
    await startAssignmentSync(tx, owner, null, now);
    return true;
  });
}

/** Some assignments were saved: the dashboard's "Last synced" moves on. */
export function markAssignmentsSynced(
  prisma: Pick<PrismaClient, "assignmentSync">,
  owner: AssignmentOwner,
  runId: string | null,
  now: Date = new Date(),
) {
  return prisma.assignmentSync.upsert({
    where: { spaceId_userId: owner },
    create: { ...owner, state: "running", runId, startedAt: now, lastSyncedAt: now },
    update: { lastSyncedAt: now },
  });
}

/** How a sync ended: done, failed or waiting for the student to sign in. */
export function finishAssignmentSync(
  prisma: Pick<PrismaClient, "assignmentSync">,
  owner: AssignmentOwner,
  outcome: { state: "done" | "failed" | "needs_sign_in"; reason: string | null },
  now: Date = new Date(),
) {
  const data = { state: outcome.state, reason: outcome.reason, finishedAt: now };
  return prisma.assignmentSync.upsert({
    where: { spaceId_userId: owner },
    create: { ...owner, ...data },
    update: data,
  });
}
