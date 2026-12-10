import { AssignmentStatus, AssignmentType } from "@rakazo/contracts";
import type { AssignmentReading } from "@rakazo/core";
import {
  assignmentDeepLink,
  assignmentListKey,
  assignmentTypeFromTitle,
  cleanAssignmentLink,
  courseCodeIn,
  platformForPage,
  syncSiteFor,
} from "@rakazo/core";
import type {
  AssignmentOwner,
  AssignmentSiteRef,
  CourseUpdateReading,
  PrismaClient,
} from "@rakazo/db";
import {
  assignmentSyncCoverage,
  finishAssignmentSync,
  finishAssignmentSyncCoverage,
  getAssignmentSync,
  JsonColumnMismatchError,
  markAssignmentsSynced,
  recordAssignmentSiteRead,
  reportJsonColumnOnce,
  saveAssignmentReadings,
  saveCourseUpdateReadings,
  siteFullyRead,
  startAssignmentSync,
} from "@rakazo/db";
import { z } from "zod";
import { loadSchoolSites, recordSyncNotesHeard, schoolSiteRefs } from "./assignment-sync.js";
import type { ClassUpdateHooks } from "./class-updates/class-updates.js";
import type { CourseUpdatePost } from "./platforms/announcements/announcements.js";
import { readAssignmentPage } from "./platforms/assignment-page.js";
import { isSignInPage, loginsForPage, signInHint, unreadSiteHints } from "./sync-coverage.js";

/** What the sync tools need: the database, and a way to tell open dashboards to read again. */
export interface AssignmentToolDeps {
  prisma: Pick<
    PrismaClient,
    | "assignment"
    | "assignmentCourse"
    | "assignmentSync"
    | "courseUpdate"
    | "vaultCredential"
    | "spaceSettingOverride"
    | "$transaction"
  >;
  /** Signals the student's open dashboards that their assignments changed. */
  changed: () => Promise<void>;
  /** Tells the student, from their class tutors, what the sync changed. */
  classUpdates?: ClassUpdateHooks;
}

/** The run doing the sync: whose dashboard it fills, and which run it is. */
export interface AssignmentSyncRun {
  owner: AssignmentOwner;
  runId: string;
}

export const NOT_A_SCHOOL_SITE =
  "This page isn't on one of the learner's saved school sites or a homework platform. Open the assignment list there first; if their course work is on this site, ask the learner to add it as a school site.";
const NOT_ON_A_SCHOOL_SITE =
  "its url must be its own page on one of the learner's saved school sites or a homework platform.";
export const NO_PAGE_READER =
  "The page reader isn't available on this computer. Read the assignment list on screen and save it with save_assignments, each with its own link.";
export const NO_READER =
  "No built-in reader for this page. Read the page with browser_snapshot and save what it lists with save_assignments.";

/** One assignment as a bot sends it in save_assignments. */
const ItemSchema = z.object({
  course: z.string().trim().min(1).max(200),
  course_code: z.string().trim().min(1).max(40).optional(),
  term: z.string().trim().min(1).max(40).optional(),
  title: z.string().trim().min(1).max(300),
  type: AssignmentType.optional(),
  due_at: z.string().datetime({ offset: true }).optional(),
  status: AssignmentStatus,
  score: z.number().finite().min(0).optional(),
  points: z.number().finite().positive().optional(),
  url: z.string().trim().min(1).max(2048),
});

/**
 * The bot's items as readings for the page's platform. Each must link to its own page on the
 * platform's host; one that doesn't (a link to another site, or no real link) is turned away by
 * itself, so one bad item never loses the rest.
 */
export function readingsFromItems(
  items: readonly unknown[],
  page: { platform: AssignmentReading["platform"]; host: string },
): { readings: AssignmentReading[]; rejected: string[] } {
  const readings: AssignmentReading[] = [];
  const rejected: string[] = [];
  items.forEach((raw, index) => {
    const parsed = ItemSchema.safeParse(raw);
    if (!parsed.success) {
      rejected.push(`Item ${index + 1}: ${parsed.error.issues[0]?.message ?? "invalid"}`);
      return;
    }
    const item = parsed.data;
    const link = cleanAssignmentLink(item.url, page.host);
    if (!link) {
      rejected.push(`"${item.title}": its url must be its own page on ${page.host}.`);
      return;
    }
    readings.push({
      platform: page.platform,
      courseName: item.course,
      courseCode: item.course_code ?? courseCodeIn(item.course),
      term: item.term,
      title: item.title,
      type: item.type ?? assignmentTypeFromTitle(item.title),
      dueAt: item.due_at ? new Date(item.due_at).toISOString() : undefined,
      status: item.status,
      score: item.score,
      points: item.points,
      url: link.url,
      // A link that lost part of its address may now be another assignment's too.
      ...(link.dropped ? { linkShared: true } : {}),
    });
  });
  return { readings: markSharedLinks(readings), rejected };
}

/** Readings that link to the same page as another in the same save, such as one announcement. */
function markSharedLinks(readings: AssignmentReading[]): AssignmentReading[] {
  const links = new Map<string, number>();
  for (const { url } of readings) if (url) links.set(url, (links.get(url) ?? 0) + 1);
  return readings.map((reading) =>
    reading.url && (links.get(reading.url) ?? 0) > 1 ? { ...reading, linkShared: true } : reading,
  );
}

/** Marks the sync as this run's, once: the dashboard shows it running from the first save. */
async function claimSync(deps: AssignmentToolDeps, run: AssignmentSyncRun) {
  const row = await getAssignmentSync(deps.prisma, run.owner);
  if (row?.state === "running" && row.runId === run.runId) return;
  await startAssignmentSync(deps.prisma, run.owner, run.runId);
}

/**
 * The run read this site, so it counts toward what the sync covered, and the list page it read
 * there, whole or not, so the courses it covers count as read and the work a whole list leaves out
 * as no longer listed.
 */
async function siteRead(
  deps: AssignmentToolDeps,
  run: AssignmentSyncRun,
  site: AssignmentSiteRef | undefined,
  list?: { key: string | undefined; complete: boolean },
) {
  if (!site) return;
  await claimSync(deps, run);
  try {
    await recordAssignmentSiteRead(
      deps.prisma,
      run.owner,
      site,
      new Date(),
      list?.key ? { key: list.key, complete: list.complete } : undefined,
    );
  } catch (error) {
    // The report then falls back to the bot's own outcome.
    if (!(error instanceof JsonColumnMismatchError)) throw error;
    reportJsonColumnOnce(
      "Assignment sync sites unreadable; a site read went unrecorded",
      error.row,
    );
  }
}

/** The sites a screen-only save took at least one item from. */
function screenSites(sites: Parameters<typeof platformForPage>[1], items: readonly unknown[]) {
  const read = new Map<string, AssignmentSiteRef>();
  for (const raw of items) {
    const url = (raw as { url?: unknown } | null)?.url;
    const site = typeof url === "string" ? platformForPage(url, sites) : undefined;
    const counted = typeof url === "string" ? syncSiteFor(url, sites) : undefined;
    if (site && counted && readingsFromItems([raw], site).readings.length)
      read.set(counted.host, counted);
  }
  return [...read.values()];
}

async function save(
  deps: AssignmentToolDeps,
  run: AssignmentSyncRun,
  readings: AssignmentReading[],
) {
  await claimSync(deps, run);
  const saved = await saveAssignmentReadings(deps.prisma, run.owner, readings);
  if (readings.length) await markAssignmentsSynced(deps.prisma, run.owner, run.runId);
  await deps.changed();
  if (readings.length) await deps.classUpdates?.saved(run.owner);
  return saved;
}

/**
 * save_assignments: what the bot read on the page, checked against the page's own site. A run
 * with no page address to check (one that reads the screen, or whose browser hasn't said where it
 * is) has each item checked against the site its own link is on instead: it still saves only
 * links on the learner's school sites and homework platforms.
 */
export async function saveAssignmentsFromPage(
  deps: AssignmentToolDeps,
  run: AssignmentSyncRun,
  page: { url: string } | undefined,
  items: readonly unknown[],
) {
  const sites = await loadSchoolSites(deps.prisma, run.owner);
  if (!page) {
    const saved = await saveScreenItems(deps, run, sites, items);
    for (const site of screenSites(sites, items)) await siteRead(deps, run, site);
    return saved;
  }
  const site = platformForPage(page.url, sites);
  if (!site) return { error: NOT_A_SCHOOL_SITE };
  const listKey = assignmentListKey(page.url);
  const read = readingsFromItems(items, site);
  const { rejected } = read;
  // The bot may have read only part of the page, so its save never says the list is whole.
  const readings = read.readings.map((reading) => (listKey ? { ...reading, listKey } : reading));
  const saved = await save(deps, run, readings);
  if (readings.length)
    await siteRead(deps, run, syncSiteFor(page.url, sites), { key: listKey, complete: false });
  return { ...saved, ...(rejected.length ? { rejected } : {}) };
}

async function saveScreenItems(
  deps: AssignmentToolDeps,
  run: AssignmentSyncRun,
  sites: Parameters<typeof platformForPage>[1],
  items: readonly unknown[],
) {
  const readings: AssignmentReading[] = [];
  const rejected: string[] = [];
  items.forEach((raw, index) => {
    const url = (raw as { url?: unknown } | null)?.url;
    const site = typeof url === "string" ? platformForPage(url, sites) : undefined;
    if (!site) {
      rejected.push(`Item ${index + 1}: ${NOT_ON_A_SCHOOL_SITE}`);
      return;
    }
    const one = readingsFromItems([raw], site);
    readings.push(...one.readings);
    rejected.push(
      ...one.rejected.map((reason) => reason.replace(/^Item 1:/, `Item ${index + 1}:`)),
    );
  });
  const saved = await save(deps, run, markSharedLinks(readings));
  return { ...saved, ...(rejected.length ? { rejected } : {}) };
}

/**
 * sync_assignments_page: the page's markup read by the platform's own parser. Deterministic and
 * cheap: no model reads the list. Links the parser finds stay on the page's own site.
 */
export async function syncAssignmentsFromHtml(
  deps: AssignmentToolDeps,
  run: AssignmentSyncRun,
  page: { url: string; html: string; note?: string },
  timeZone: string,
) {
  const sites = await loadSchoolSites(deps.prisma, run.owner);
  const site = platformForPage(page.url, sites);
  if (!site) return { error: NOT_A_SCHOOL_SITE };
  const result = await readAssignmentPage({
    html: page.html,
    url: page.url,
    now: new Date(),
    timeZone,
    savedAs: site.platform,
  });
  const signIn = isSignInPage(page.html)
    ? signInHint(await loginsForPage(deps.prisma, run.owner, page.url, sites))
    : undefined;
  if (!result) return { error: signIn ?? NO_READER };
  if (result.updates) {
    const posts = await saveReadPosts(deps, run, result.updates, site);
    return {
      platform: result.platform,
      ...posts,
      ...(result.warnings.length ? { warnings: result.warnings } : {}),
    };
  }
  const listKey = assignmentListKey(page.url);
  const readings = result.readings.map((reading) => {
    const url = reading.url ? assignmentDeepLink(reading.url, site.host) : undefined;
    return { ...reading, url, ...(listKey ? { listKey } : {}) };
  });
  const saved = readings.length ? await save(deps, run, readings) : { added: 0, updated: 0 };
  // Only a list counts as reading the site: a sign-in, home or account page does not. A list cut
  // short by the page browser is not whole.
  if (readings.length || result.listFound)
    await siteRead(deps, run, syncSiteFor(page.url, sites), {
      key: listKey,
      complete: !!result.listComplete && !page.note,
    });
  // The page browser's note, such as a page cut short: assignments after the cut were not read.
  const warnings = [
    ...(signIn && !readings.length ? [signIn] : []),
    ...result.warnings,
    ...(page.note ? [page.note] : []),
  ];
  return {
    platform: result.platform,
    ...saved,
    ...(warnings.length ? { warnings } : {}),
  };
}

/**
 * Announcements a reader found on the page, saved like the bot's save_course_updates. An API
 * list names its course only by id, so the post joins the saved course whose assignments link
 * into that course.
 */
async function saveReadPosts(
  deps: AssignmentToolDeps,
  run: AssignmentSyncRun,
  posts: readonly CourseUpdatePost[],
  site: { platform: AssignmentReading["platform"]; host: string },
) {
  const courses = await deps.prisma.assignment.findMany({
    where: { ...run.owner, url: { not: null } },
    select: { url: true, course: { select: { name: true, code: true } } },
  });
  const courseFor = (ref: CourseUpdatePost["courseRef"]) => {
    const pattern = ref?.canvasCourseId
      ? new RegExp(`/courses/${ref.canvasCourseId}(?:/|$)`)
      : ref?.orgUnitId
        ? new RegExp(`[?&]ou=${ref.orgUnitId}(?:&|$)`)
        : undefined;
    return pattern && courses.find((row) => row.url && pattern.test(row.url))?.course;
  };
  const readings: CourseUpdateReading[] = posts.map(({ courseRef, body, ...post }) => {
    const course = courseRef ? courseFor(courseRef) : undefined;
    const url = post.url ? assignmentDeepLink(post.url, site.host) : undefined;
    return {
      ...post,
      ...(course ? { courseName: course.name, courseCode: course.code ?? undefined } : {}),
      platform: site.platform,
      url,
      ...(body ? { body } : {}),
    };
  });
  const { saved, unknownCourses } = await saveCourseUpdateReadings(
    deps.prisma,
    run.owner,
    readings,
  );
  if (saved) await deps.classUpdates?.saved(run.owner);
  return {
    posts_saved: saved,
    ...(unknownCourses.length
      ? { not_saved: `Not on the dashboard yet, sync the course's assignments first.` }
      : {}),
  };
}

const ReportSchema = z.object({
  outcome: z.enum(["done", "failed", "needs_sign_in"]),
  reason: z.string().trim().max(300).optional(),
});

export const SITES_LEFT =
  "Not every site was read whole this run. Read what is left below, then report again. For any you can't read, report again with a reason naming it and why.";

/** Whether this run has not been sent back yet: the sync row was claimed when it started. */
async function firstReportOfRun(deps: AssignmentToolDeps, run: AssignmentSyncRun) {
  const row = await getAssignmentSync(deps.prisma, run.owner);
  return !row?.bouncedAt || !row.startedAt || row.bouncedAt < row.startedAt;
}

/**
 * report_assignment_sync: how the sync ended, shown on the dashboard. The sites the run read
 * decide it (see finishAssignmentSyncCoverage); the bot's outcome only adds a sign-in wait. The
 * first report of a run that left sites or courses unread, with a reason or not, is sent back once
 * with where each is, so a run never ends at a home or sign-in page it could have gone past; the
 * report after that is taken as it is.
 */
export async function reportAssignmentSync(
  deps: AssignmentToolDeps,
  run: AssignmentSyncRun,
  args: unknown,
) {
  const parsed = ReportSchema.safeParse(args);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "invalid" };
  const { outcome } = parsed.data;
  const reason = parsed.data.reason || null;
  const saved = await loadSchoolSites(deps.prisma, run.owner);
  const expected = schoolSiteRefs(saved);
  let result: { state: string; not_synced?: string[] };
  try {
    if (outcome !== "needs_sign_in" && (await firstReportOfRun(deps, run))) {
      const covered = await assignmentSyncCoverage(deps.prisma, run.owner, expected);
      const left = unreadSiteHints(covered.sites, covered.since, saved);
      if (covered.state !== "done" && left.length) {
        await deps.prisma.assignmentSync.updateMany({
          where: run.owner,
          data: { bouncedAt: new Date() },
        });
        return { error: SITES_LEFT, left };
      }
    }
    const { state, sites, since } = await finishAssignmentSyncCoverage(deps.prisma, run.owner, {
      expected,
      outcome,
      reason,
    });
    const missed = sites.filter((site) => !siteFullyRead(site, since)).map((site) => site.host);
    result = { state, ...(state === "partial" ? { not_synced: missed } : {}) };
  } catch (error) {
    if (!(error instanceof JsonColumnMismatchError)) throw error;
    reportJsonColumnOnce("Assignment sync sites unreadable; kept the bot's outcome", error.row);
    await finishAssignmentSync(deps.prisma, run.owner, { state: outcome, reason });
    result = { state: outcome };
  }
  // The run got to its report, so the announcements it was asked for were asked. The cost note
  // waits for a message to the student (recordSyncCostHeard, at run completion).
  if (outcome !== "needs_sign_in") await recordSyncNotesHeard(deps.prisma, run.owner, run.runId);
  await deps.changed();
  await deps.classUpdates?.syncEnded(run.owner);
  return { ok: true, ...result };
}
