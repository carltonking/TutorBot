import type { AssignmentPlatformId } from "@rakazo/contracts";
import {
  assignmentPlatform,
  currentAssignmentListKey,
  hostWithin,
  samePlatformFamily,
} from "@rakazo/core";
import { z } from "zod";
import type { PrismaClient } from "../database/client.js";
import { readJsonColumn } from "../database/json-column.js";
import type { AssignmentOwner } from "./assignments.js";

const SyncTime = z.string().datetime().nullable();

/**
 * `assignment_syncs.sites`: each site the sync covers and when a run last read it. A read is a
 * page a platform reader found a list on, or a save of at least one assignment from the site.
 * `missed` names the site's courses the last run that read it did not reach.
 */
export const AssignmentSyncSites = z.array(
  z.object({
    host: z.string(),
    platform: z.string(),
    lastSyncedAt: SyncTime,
    missed: z.array(z.object({ name: z.string(), lastSyncedAt: SyncTime })).optional(),
  }),
);
export type StoredSyncSite = z.infer<typeof AssignmentSyncSites>[number];

/**
 * `assignment_syncs.lists`: each list page a reader found (by assignmentListKey), when a run last
 * read it, and whether that read saw the whole list: one page, with no next page after it.
 */
export const AssignmentSyncLists = z.array(
  z.object({ key: z.string(), readAt: z.string().datetime(), complete: z.boolean() }),
);
export type StoredSyncList = z.infer<typeof AssignmentSyncLists>[number];

/** A list read this long ago says nothing about the next sync; older entries are dropped. */
const LIST_READ_KEPT_MS = 30 * 24 * 60 * 60_000;

/** The stored list reads; a row in another shape is refused. */
export function storedAssignmentSyncLists(row: { id: string; lists: unknown }) {
  const stored = readJsonColumn(
    AssignmentSyncLists,
    row.lists ?? [],
    { table: "assignment_syncs", column: "lists", id: row.id },
    "reject",
  );
  // Keys stored before a session or per-visit parameter was dropped are written as they are now
  // (the cleaned list is saved with the next read); the newest read of a key that merges wins.
  const merged = new Map<string, StoredSyncList>();
  for (const list of stored) {
    const key = currentAssignmentListKey(list.key);
    const same = merged.get(key);
    if (!same || same.readAt < list.readAt)
      merged.set(key, { ...list, key, complete: list.complete });
  }
  return [...merged.values()];
}

/** The lists read since `since`; with `complete`, only those read whole. */
export function listsReadSince(
  lists: readonly StoredSyncList[],
  since: Date | null,
  complete = false,
): Set<string> {
  return new Set(
    lists
      .filter((list) => Date.parse(list.readAt) >= (since?.getTime() ?? 0))
      .filter((list) => !complete || list.complete)
      .map((list) => list.key),
  );
}

/** A site by its host and platform id, as `syncSiteFor` names it. */
export type AssignmentSiteRef = Pick<StoredSyncSite, "host" | "platform">;

/** How a sync ended once its coverage is counted. */
export type AssignmentCoverageState = "done" | "partial" | "failed" | "needs_sign_in";

/** A course a sync saw on a site in the last two weeks, and whether this run read it. */
export type SiteCourse = {
  name: string;
  lastSyncedAt: string | null;
  /** The newest saved link of its assignments on the site, to find the course by. */
  link: string | null;
  /** Whether this run read all the course's lists: its assignments, and its quizzes if it has any. */
  read: boolean;
  /** The course's assignments were read (a quizzes list read says nothing of them). */
  assignmentsRead: boolean;
  /** The course's quizzes list was read, or no quizzes were saved for it. */
  quizzesRead: boolean;
  /** The newest saved link of the course's quizzes, to find its quizzes list by. */
  quizLink: string | null;
};

/** A site as this run covered it, with the courses seen on it lately. */
export type CoveredSite = StoredSyncSite & { courses: SiteCourse[] };

/** A course whose assignments were seen this long ago is still one a sync of its site should read. */
const RECENT_COURSE_MS = 14 * 24 * 60 * 60_000;

type SyncTx = Pick<PrismaClient, "assignmentSync" | "assignment" | "$executeRaw">;
type Transactor<Tx extends SyncTx> = { $transaction<T>(work: (tx: Tx) => Promise<T>): Promise<T> };

/** Serializes changes to one student's sync row until the transaction ends. */
export async function lockAssignmentSync(
  tx: Pick<PrismaClient, "$executeRaw">,
  owner: AssignmentOwner,
): Promise<void> {
  await tx.$executeRaw`
    SELECT pg_advisory_xact_lock(hashtextextended(${`assignment-sync:${owner.spaceId}:${owner.userId}`}, 0))`;
}

/** The stored site list; a row a newer or broken writer left in another shape is refused. */
export function storedAssignmentSyncSites(row: { id: string; sites: unknown }) {
  return readJsonColumn(
    AssignmentSyncSites,
    row.sites ?? [],
    { table: "assignment_syncs", column: "sites", id: row.id },
    "reject",
  );
}

/** Whether a run that started at `since` read the site. */
export function siteReadSince(site: StoredSyncSite, since: Date | null): boolean {
  return site.lastSyncedAt !== null && Date.parse(site.lastSyncedAt) >= (since?.getTime() ?? 0);
}

/**
 * Whether two entries are one site: one host within the other, of one platform. An entry saved
 * as "other" is whatever platform its host is, so entries written before sites were named by
 * their platform's host ("www.gradescope.com" as other) merge with the current one.
 */
export function sameSyncSite(left: AssignmentSiteRef, right: AssignmentSiteRef): boolean {
  const nested = hostWithin(left.host, right.host) || hostWithin(right.host, left.host);
  return (
    nested &&
    (samePlatformFamily(left.platform, right.platform) ||
      left.platform === "other" ||
      right.platform === "other")
  );
}

/**
 * The run read this site, and the list page it read there when a reader found one: the sync row
 * was claimed first, so it exists.
 */
export async function recordAssignmentSiteRead<Tx extends SyncTx>(
  prisma: Transactor<Tx>,
  owner: AssignmentOwner,
  site: AssignmentSiteRef,
  now: Date = new Date(),
  list?: Pick<StoredSyncList, "key" | "complete">,
): Promise<void> {
  await prisma.$transaction(async (tx) => {
    await lockAssignmentSync(tx, owner);
    const row = await tx.assignmentSync.findUnique({
      where: { spaceId_userId: owner },
      select: { id: true, sites: true, lists: true },
    });
    if (!row) return;
    const sites = storedAssignmentSyncSites(row).filter((entry) => entry.host !== site.host);
    sites.push({ host: site.host, platform: site.platform, lastSyncedAt: now.toISOString() });
    if (!list) {
      await tx.assignmentSync.update({ where: { id: row.id }, data: { sites } });
      return;
    }
    const kept = now.getTime() - LIST_READ_KEPT_MS;
    const lists = storedAssignmentSyncLists(row).filter(
      (entry) => entry.key !== list.key && Date.parse(entry.readAt) >= kept,
    );
    lists.push({ key: list.key, readAt: now.toISOString(), complete: list.complete });
    await tx.assignmentSync.update({ where: { id: row.id }, data: { sites, lists } });
  });
}

/** Brightspace keeps quizzes on a list of their own, apart from the assignments. */
const QUIZ_PATH = "/d2l/lms/quizzing/";

/** Whether an address (a link, or a list key without its scheme) is a Brightspace quizzes page. */
function isQuizAddress(address: string): boolean {
  const full = URL.canParse(address) ? address : `https://${address}`;
  return URL.canParse(full) && new URL(full).pathname.startsWith(QUIZ_PATH);
}

/**
 * The course a page or list address is in, where the address shows it: a "/courses/<id>" path
 * or a Brightspace "ou" parameter. A list key is an address without its scheme.
 */
function courseOfAddress(address: string): string | undefined {
  const full = URL.canParse(address) ? address : `https://${address}`;
  if (!URL.canParse(full)) return undefined;
  const url = new URL(full);
  const host = url.hostname.replace(/^www\./, "");
  const path = url.pathname.match(/^\/courses\/(\d+)/)?.[1];
  if (path) return `${host}/courses/${path}`;
  const ou = url.searchParams.get("ou");
  if (url.pathname.startsWith("/d2l/") && ou) return `${host}/ou/${ou}`;
  return undefined;
}

type RecentRow = {
  courseId: string;
  platform: string;
  url: string | null;
  listKey: string | null;
  lastSeenAt: Date;
  course: { name: string };
};

/**
 * Whether the run read the row's course list: it saw the row, read the list the row was last on,
 * or read a list in the row's course (an empty list, or one the row's work has dropped off).
 */
function rowListRead(
  row: RecentRow,
  since: Date | null,
  lists: ReadonlySet<string>,
  courses: ReadonlySet<string>,
  quizCourses: ReadonlySet<string>,
): boolean {
  if (row.lastSeenAt.getTime() >= (since?.getTime() ?? 0)) return true;
  if (row.listKey && lists.has(currentAssignmentListKey(row.listKey))) return true;
  const course = row.url ? courseOfAddress(row.url) : undefined;
  // A quiz is on the course's quizzes list, which only a read of that list covers.
  return course !== undefined && (rowIsQuiz(row) ? quizCourses : courses).has(course);
}

/** Whether the row is a Brightspace quiz, by its link or the list it was last read on. */
function rowIsQuiz(row: RecentRow): boolean {
  return (!!row.url && isQuizAddress(row.url)) || (!!row.listKey && isQuizAddress(row.listKey));
}

/** Whether a saved assignment came from this site: its platform, and its link on the site. */
function siteHolds(site: AssignmentSiteRef, row: RecentRow): boolean {
  if (row.platform !== "other" && !samePlatformFamily(row.platform, site.platform)) return false;
  if (!row.url || !URL.canParse(row.url)) return row.platform !== "other";
  const host = new URL(row.url).hostname;
  return (
    hostWithin(host, site.host) ||
    assignmentPlatform(site.platform as AssignmentPlatformId).hosts.some((shared) =>
      hostWithin(host, shared),
    )
  );
}

/**
 * The courses seen on a site lately, each read this run when one of its assignments was or a list
 * of it was found (see rowListRead).
 */
function siteCourses(
  site: AssignmentSiteRef,
  rows: readonly RecentRow[],
  since: Date | null,
  lists: ReadonlySet<string>,
) {
  const coursesOf = (keys: string[]) =>
    new Set(keys.map(courseOfAddress).filter((course) => course !== undefined));
  const listCourses = coursesOf([...lists].filter((key) => !isQuizAddress(key)));
  const quizCourses = coursesOf([...lists].filter(isQuizAddress));
  // Per course: whether each kind of list has a saved row, and whether a row of that kind was read.
  const courses = new Map<
    string,
    { course: SiteCourse; work: boolean; workRead: boolean; quizzes: boolean; quizzesRead: boolean }
  >();
  for (const row of rows.filter((candidate) => siteHolds(site, candidate))) {
    const seen = row.lastSeenAt.toISOString();
    const read = rowListRead(row, since, lists, listCourses, quizCourses);
    const quiz = rowIsQuiz(row);
    let entry = courses.get(row.courseId);
    if (!entry) {
      entry = {
        course: {
          name: row.course.name,
          lastSyncedAt: seen,
          link: quiz ? null : row.url,
          read: false,
          assignmentsRead: false,
          quizzesRead: false,
          quizLink: null,
        },
        work: false,
        workRead: false,
        quizzes: false,
        quizzesRead: false,
      };
      courses.set(row.courseId, entry);
    }
    const { course } = entry;
    if (quiz) {
      entry.quizzes = true;
      entry.quizzesRead ||= read;
      if (row.url && (!course.quizLink || (course.lastSyncedAt ?? "") < seen))
        course.quizLink = row.url;
    } else {
      entry.work = true;
      entry.workRead ||= read;
      if (row.url && (!course.link || (course.lastSyncedAt ?? "") < seen)) course.link = row.url;
    }
    if ((course.lastSyncedAt ?? "") < seen) course.lastSyncedAt = seen;
  }
  return [...courses.values()].map(({ course, work, workRead, quizzes, quizzesRead }) => {
    course.assignmentsRead = !work || workRead;
    course.quizzesRead = !quizzes || quizzesRead;
    course.read = course.assignmentsRead && course.quizzesRead;
    return course;
  });
}

/**
 * What this run covered of each expected site (the saved school sites, plus each homework
 * platform it read), from the stored reads and the assignments saved lately. A site read this run
 * still misses each course seen on it in the last two weeks that the run did not reach. A site
 * the list has no read for yet (a list started after it was last read) takes its newest saved
 * assignment's time, so it never shows as never synced.
 */
export async function assignmentSyncCoverage(
  tx: Pick<PrismaClient, "assignmentSync" | "assignment">,
  owner: AssignmentOwner,
  expected: readonly AssignmentSiteRef[],
  now: Date = new Date(),
): Promise<{
  state: Exclude<AssignmentCoverageState, "needs_sign_in">;
  sites: CoveredSite[];
  since: Date | null;
}> {
  const [row, rows] = await Promise.all([
    tx.assignmentSync.findUnique({
      where: { spaceId_userId: owner },
      select: { id: true, sites: true, lists: true, startedAt: true },
    }),
    tx.assignment.findMany({
      where: { ...owner, lastSeenAt: { gte: new Date(now.getTime() - RECENT_COURSE_MS) } },
      select: {
        courseId: true,
        platform: true,
        url: true,
        listKey: true,
        lastSeenAt: true,
        course: { select: { name: true } },
      },
    }),
  ]);
  const stored = row ? storedAssignmentSyncSites(row) : [];
  const since = row?.startedAt ?? null;
  const lists = listsReadSince(row ? storedAssignmentSyncLists(row) : [], since);
  // A site whose sign-in opens its courses on another platform (Cengage on WebAssign) is read
  // when that platform is.
  const readsFor = (site: AssignmentSiteRef) => (entry: StoredSyncSite) =>
    sameSyncSite(site, entry) ||
    (assignmentPlatform(site.platform as AssignmentPlatformId).opensOn ?? []).some((platform) =>
      samePlatformFamily(platform, entry.platform),
    );
  const lastRead = (site: AssignmentSiteRef) =>
    stored
      .filter(readsFor(site))
      .reduce<string | null>(
        (last, entry) =>
          entry.lastSyncedAt && (!last || entry.lastSyncedAt > last) ? entry.lastSyncedAt : last,
        null,
      );
  const listed: AssignmentSiteRef[] = [];
  for (const site of expected)
    if (!listed.some((seen) => sameSyncSite(seen, site))) listed.push(site);
  for (const entry of stored)
    if (siteReadSince(entry, since) && !listed.some((seen) => sameSyncSite(seen, entry)))
      listed.push({ host: entry.host, platform: entry.platform });
  const sites = listed.map((site): CoveredSite => {
    const courses = siteCourses(site, rows, since, lists);
    const newestSaved = courses.reduce<string | null>(
      (last, course) =>
        course.lastSyncedAt && (!last || course.lastSyncedAt > last) ? course.lastSyncedAt : last,
      null,
    );
    const entry = { ...site, lastSyncedAt: lastRead(site) ?? newestSaved };
    const missed = siteReadSince(entry, since)
      ? courses
          .filter((course) => !course.read)
          .map(({ name, lastSyncedAt }) => ({ name, lastSyncedAt }))
      : [];
    return { ...entry, ...(missed.length ? { missed } : {}), courses };
  });
  const read = sites.filter((site) => siteReadSince(site, since));
  const whole = read.filter((site) => !site.missed?.length);
  const state = !read.length ? "failed" : whole.length === sites.length ? "done" : "partial";
  return { state, sites, since };
}

/** Whether the run read the whole site: the site, and every course seen on it lately. */
export function siteFullyRead(site: StoredSyncSite, since: Date | null): boolean {
  return siteReadSince(site, since) && !site.missed?.length;
}

/**
 * Ends the sync with the state its coverage shows (see assignmentSyncCoverage): done when the run
 * read every expected site whole, partial when it read some, and failed when it read none. The
 * bot's own outcome only adds a site waiting for the student's sign-in. Its reason is kept when
 * its outcome agrees, or with a partial sync it reported done, where it says what was left. The
 * row keeps the sites, each with its last read and the courses missed, for the dashboard to name.
 */
export async function finishAssignmentSyncCoverage<Tx extends SyncTx>(
  prisma: Transactor<Tx>,
  owner: AssignmentOwner,
  report: {
    expected: readonly AssignmentSiteRef[];
    outcome: "done" | "failed" | "needs_sign_in";
    reason: string | null;
  },
  now: Date = new Date(),
): Promise<{ state: AssignmentCoverageState; sites: CoveredSite[]; since: Date | null }> {
  return prisma.$transaction(async (tx) => {
    await lockAssignmentSync(tx, owner);
    const covered = await assignmentSyncCoverage(tx, owner, report.expected, now);
    const state = report.outcome === "needs_sign_in" ? report.outcome : covered.state;
    const reason =
      report.outcome === state || (report.outcome === "done" && state === "partial")
        ? report.reason
        : null;
    const sites: StoredSyncSite[] = covered.sites.map(({ courses: _courses, ...site }) => site);
    const data = { state, reason, finishedAt: now, sites };
    await tx.assignmentSync.upsert({
      where: { spaceId_userId: owner },
      create: { ...owner, ...data },
      update: data,
    });
    return { state, sites: covered.sites, since: covered.since };
  });
}
