import type { AssignmentReading } from "@rakazo/core";
import {
  assignmentCourseKey,
  assignmentCourseNameKey,
  assignmentPlatform,
  assignmentSourceKey,
  assignmentTitleKey,
  assignmentTitleSourceKey,
  courseNameWithoutCode,
  hostWithin,
  platformFamily,
  samePlatformFamily,
  withoutLinkSecrets,
} from "@rakazo/core";
import type { Prisma, PrismaClient } from "../database/client.js";
import { isUniqueViolation } from "../database/prisma-errors.js";
import { lockAssignmentSync } from "./assignment-sync-sites.js";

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
 * The student's own fields (minutes, priority, notes, done) are never here, so a sync can't change them.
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
    ...(reading.dueAt
      ? { dueAt: new Date(reading.dueAt) }
      : reading.dueAt === null
        ? { dueAt: null }
        : {}),
    // "unknown" is the page not saying, not the work going back to undone.
    ...(reading.status !== "unknown" ? { status: reading.status } : {}),
    ...(reading.score !== undefined ? { score: reading.score } : {}),
    ...(reading.points !== undefined ? { points: reading.points } : {}),
    ...(reading.url ? { url: reading.url } : {}),
    ...(reading.listKey ? { listKey: reading.listKey } : {}),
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
  sourceKey: string = assignmentSourceKey(reading),
): Prisma.AssignmentUncheckedCreateInput {
  return {
    spaceId: owner.spaceId,
    userId: owner.userId,
    courseId,
    platform: reading.platform,
    sourceKey,
    externalId: reading.externalId ?? null,
    title: reading.title,
    type: reading.type ?? "other",
    dueAt: reading.dueAt ? new Date(reading.dueAt) : null,
    status: reading.status,
    score: reading.score ?? null,
    points: reading.points ?? null,
    url: reading.url ?? null,
    listKey: reading.listKey ?? null,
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
 * The course a reading belongs to. A course first saved by its name (the page showed no code)
 * takes the code's key once some platform shows the code, and a course saved twice, once by name
 * and once by code, is merged into the code's, so one course never shows as two cards. A reading
 * with only a name finds a course saved by code under the same name.
 */
async function courseFor(
  prisma: AssignmentDb,
  owner: AssignmentOwner,
  reading: AssignmentReading,
): Promise<string> {
  const key = assignmentCourseKey(reading);
  // The first name seen stays; a code or term is filled in once some platform shows it.
  const shown = {
    ...(reading.courseCode ? { code: reading.courseCode } : {}),
    ...(reading.term ? { term: reading.term } : {}),
  };
  const create = () =>
    prisma.assignmentCourse.upsert({
      where: { spaceId_userId_key: { ...owner, key } },
      create: {
        ...owner,
        key,
        name: reading.courseName,
        code: reading.courseCode ?? null,
        term: reading.term ?? null,
      },
      update: shown,
      select: { id: true },
    });
  const nameKey = assignmentCourseNameKey(reading.courseName);
  if (key === nameKey) {
    const exact = await prisma.assignmentCourse.findUnique({
      where: { spaceId_userId_key: { ...owner, key } },
      select: { id: true },
    });
    if (exact) return exact.id;
    const courses = await prisma.assignmentCourse.findMany({
      where: { ...owner, key: { startsWith: "code:" } },
      select: { id: true, name: true },
    });
    // "CSCI-UA 101 Intro to Computer Science" is the course a page calls "Intro to Computer
    // Science", when no other course could be.
    const named = courses.filter(
      (course) =>
        assignmentCourseNameKey(course.name) === key ||
        assignmentCourseNameKey(courseNameWithoutCode(course.name)) === key,
    );
    return named.length === 1 ? named[0]!.id : (await create()).id;
  }
  const [byCode, byName] = await Promise.all(
    [key, nameKey].map((courseKey) =>
      prisma.assignmentCourse.findUnique({
        where: { spaceId_userId_key: { ...owner, key: courseKey } },
        select: { id: true },
      }),
    ),
  );
  if (byName && !byCode) {
    await prisma.assignmentCourse.update({
      where: { id: byName.id },
      data: { key, ...shown },
    });
    return byName.id;
  }
  const courseId = byCode?.id ?? (await create()).id;
  if (byName) {
    await prisma.assignment.updateMany({
      where: { ...owner, courseId: byName.id },
      data: { courseId },
    });
    // Only once it is empty: a sync saving into it at this moment keeps its assignment.
    await prisma.assignmentCourse.deleteMany({
      where: { ...owner, id: byName.id, assignments: { none: {} } },
    });
  }
  return courseId;
}

type SavedAssignment = {
  id: string;
  courseId: string;
  platform: string;
  sourceKey: string;
  title: string;
  url: string | null;
  lastSeenAt: Date;
};

/**
 * Whether a saved row may be this reading's: same platform (Cengage and its MindTap path are
 * one), or a link saved as "other" on it.
 */
function samePlatform(row: SavedAssignment, platform: AssignmentReading["platform"]): boolean {
  if (samePlatformFamily(row.platform, platform)) return true;
  if (row.platform !== "other" || !row.url || !URL.canParse(row.url)) return false;
  const host = new URL(row.url).hostname;
  return assignmentPlatform(platform).hosts.some((site) => hostWithin(host, site));
}

/**
 * The saved assignment a reading is, if any. A row keeps the key it was first saved under, while
 * the same assignment can show up under another one: a closed assignment loses its link and id,
 * a link several assignments share is keyed by title only when they were saved in one call, and
 * a homework platform's rows were once saved as "other". So besides its own key, a reading
 * matches a row in its course with the same title, unless both carry different ids or links.
 * `keyTaken` says the reading's own key belongs to another assignment (a link it shares).
 */
async function savedMatch(
  prisma: AssignmentDb,
  owner: AssignmentOwner,
  reading: AssignmentReading,
  courseId: string,
  sourceKey: string,
  claimed: ReadonlySet<string>,
): Promise<{ match?: SavedAssignment; keyTaken: boolean }> {
  const platforms = reading.platform === "other" ? [] : platformFamily(reading.platform);
  const rows = (
    await prisma.assignment.findMany({
      where: {
        ...owner,
        platform: { in: [...platforms, "other"] },
        OR: [{ sourceKey }, { courseId }],
      },
      select: {
        id: true,
        courseId: true,
        platform: true,
        sourceKey: true,
        title: true,
        url: true,
        lastSeenAt: true,
      },
    })
  )
    .filter((row) => samePlatform(row, reading.platform))
    // Two readings of one save keyed by course and title (two closed "Quiz" rows) are two rows.
    .filter((row) => !(sourceKey.startsWith("title:") && claimed.has(row.id)));
  const title = assignmentTitleKey(reading.title);
  const keyed = rows.find((row) => row.sourceKey === sourceKey);
  const keyTaken = rows.some(
    (row) => samePlatformFamily(row.platform, reading.platform) && row.sourceKey === sourceKey,
  );
  // One page saved under two titles is two assignments sharing a link, never a rename.
  if (keyed && (!keyed.sourceKey.startsWith("url:") || assignmentTitleKey(keyed.title) === title))
    return { match: keyed, keyTaken };
  const ownLink = !reading.externalId && reading.url && !reading.linkShared;
  const titled = rows
    .filter(
      (row) =>
        row.courseId === courseId &&
        assignmentTitleKey(row.title) === title &&
        !(reading.externalId && row.sourceKey.startsWith("id:")) &&
        !(ownLink && row.sourceKey.startsWith("url:") && row.url !== reading.url),
    )
    .sort(
      (a, b) =>
        Number(b.platform === reading.platform) - Number(a.platform === reading.platform) ||
        b.lastSeenAt.getTime() - a.lastSeenAt.getTime(),
    );
  if (titled[0] || reading.externalId || ownLink) return { match: titled[0], keyTaken };
  // A closed row, with no id or link left, may carry the long form of a title its id row was
  // saved under ("Problem Set 10" for "PS 10"): it is that row when no other row could be.
  const renamed = rows.filter(
    (row) =>
      row.courseId === courseId &&
      row.sourceKey.startsWith("id:") &&
      !claimed.has(row.id) &&
      shortFormOf(row.title, reading.title),
  );
  return { match: renamed.length === 1 ? renamed[0] : undefined, keyTaken };
}

/** A title's letters and numbers, lower case: "PS 10" reads "ps10". */
function compactTitle(title: string): string {
  return title.toLowerCase().replace(/[^\p{L}\d]/gu, "");
}

/** A title's words by their first letter, numbers kept whole: "Problem Set 10" reads "ps10". */
function titleInitials(title: string): string {
  return (title.toLowerCase().match(/\p{L}+|\d+/gu) ?? [])
    .map((word) => (/^\d/.test(word) ? word : word[0]))
    .join("");
}

/** Whether one title is the other's initials with the same numbers, such as "PS 10". */
function shortFormOf(a: string, b: string): boolean {
  const matches = (short: string, long: string) => {
    const compact = compactTitle(short);
    return /\d/.test(compact) && compact.length >= 3 && compact === titleInitials(long);
  };
  return matches(a, b) || matches(b, a);
}

/**
 * Saves what a sync read. Each reading updates the assignment it already is (see savedMatch) or
 * adds a new one, so saving the same page twice changes nothing new. A saved row takes the
 * reading's platform id once one is known, and its platform once a homework platform's own name
 * replaces "other". Assignments the readings leave out are kept: a sync that only reached some
 * pages must never wipe the rest.
 */
export async function saveAssignmentReadings(
  prisma: AssignmentDb,
  owner: AssignmentOwner,
  readings: readonly AssignmentReading[],
  now: Date = new Date(),
): Promise<AssignmentSaveResult> {
  const courseIds = new Map<string, string>();
  const titleKeys = new Map<string, number>();
  const claimed = new Set<string>();
  let added = 0;
  let updated = 0;
  for (const reading of readings) {
    const courseKey = assignmentCourseKey(reading);
    let courseId = courseIds.get(courseKey);
    if (!courseId) {
      courseId = await upsertRacingSyncs(() => courseFor(prisma, owner, reading));
      courseIds.set(courseKey, courseId);
    }
    // The second of two same-titled readings with no id or link of their own is a second row.
    let sourceKey = assignmentSourceKey(reading);
    if (sourceKey.startsWith("title:")) {
      const seen = titleKeys.get(sourceKey) ?? 0;
      titleKeys.set(sourceKey, seen + 1);
      if (seen) sourceKey = `${sourceKey}#${seen + 1}`;
    }
    const key = sourceKey;
    const saved = await upsertRacingSyncs(() =>
      saveReading(prisma, owner, reading, courseId, now, key, claimed),
    );
    claimed.add(saved.id);
    if (saved.added) added++;
    else updated++;
  }
  if (readings.length) await cleanStoredLinks(prisma, owner);
  return { added, updated };
}

/**
 * Links saved before their session parts were dropped (a signed file link, a session id in the
 * path) lose those parts on the student's next sync.
 */
async function cleanStoredLinks(prisma: AssignmentDb, owner: AssignmentOwner) {
  const rows = await prisma.assignment.findMany({
    where: { ...owner, url: { not: null } },
    select: { id: true, url: true },
  });
  for (const row of rows) {
    const url = row.url && withoutLinkSecrets(row.url);
    if (url !== row.url)
      await prisma.assignment.updateMany({ where: { id: row.id, ...owner }, data: { url } });
  }
}

async function saveReading(
  prisma: AssignmentDb,
  owner: AssignmentOwner,
  reading: AssignmentReading,
  courseId: string,
  now: Date,
  sourceKey: string,
  claimed: ReadonlySet<string>,
): Promise<{ id: string; added: boolean }> {
  const { match, keyTaken } = await savedMatch(
    prisma,
    owner,
    reading,
    courseId,
    sourceKey,
    claimed,
  );
  const freeKey = keyTaken ? assignmentTitleSourceKey(reading) : sourceKey;
  if (!match) {
    const where = {
      spaceId_userId_platform_sourceKey: {
        ...owner,
        platform: reading.platform,
        sourceKey: freeKey,
      },
    };
    // Another sync of the same page may have added it a moment ago: then this updates it.
    const row = await prisma.assignment.upsert({
      where,
      create: assignmentSyncCreate(owner, reading, courseId, now, freeKey),
      update: assignmentSyncUpdate(reading, courseId, now),
      select: { id: true },
    });
    return { id: row.id, added: true };
  }
  const update = assignmentSyncUpdate(reading, courseId, now);
  // A row saved as "other" moves onto its platform; Cengage and MindTap rows stay as saved.
  const rekey =
    match.platform === "other" && reading.platform !== "other"
      ? { platform: reading.platform, sourceKey: freeKey }
      : reading.externalId && match.sourceKey !== sourceKey
        ? { sourceKey }
        : undefined;
  try {
    await prisma.assignment.update({ where: { id: match.id }, data: { ...update, ...rekey } });
  } catch (error) {
    // Another sync took that key a moment ago; the row keeps its old one.
    if (!rekey || !isUniqueViolation(error)) throw error;
    await prisma.assignment.update({ where: { id: match.id }, data: update });
  }
  return { id: match.id, added: false };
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
  // A link saved with its session parts shows without them until the next sync cleans it.
  const shown = assignments.map((row) =>
    row.url ? { ...row, url: withoutLinkSecrets(row.url) } : row,
  );
  return { courses, assignments: shown };
}

/** The fields the student edits. Undefined leaves a field as it is. */
export interface AssignmentStudentFields {
  estimatedMinutes?: number | null;
  priority?: string;
  notes?: string;
  done?: boolean;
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
      ...(fields.done !== undefined ? { done: fields.done } : {}),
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
  // Notes an earlier run was holding as owed are dropped: this run didn't carry them.
  const data = {
    state: "running",
    reason: null,
    runId,
    startedAt: now,
    finishedAt: null,
    pendingCostRuns: null,
    pendingCostUsd: null,
    pendingAnnouncementsAt: null,
  };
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
    await lockAssignmentSync(tx as unknown as Pick<PrismaClient, "$executeRaw">, owner);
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
