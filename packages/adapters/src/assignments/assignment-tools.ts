import { AssignmentStatus, AssignmentType } from "@rakazo/contracts";
import type { AssignmentReading } from "@rakazo/core";
import {
  assignmentDeepLink,
  assignmentTypeFromTitle,
  cleanAssignmentLink,
  courseCodeIn,
  platformForPage,
} from "@rakazo/core";
import type { AssignmentOwner, AssignmentSiteRef, PrismaClient } from "@rakazo/db";
import {
  finishAssignmentSync,
  finishAssignmentSyncCoverage,
  getAssignmentSync,
  JsonColumnMismatchError,
  markAssignmentsSynced,
  recordAssignmentSiteRead,
  reportJsonColumnOnce,
  saveAssignmentReadings,
  siteReadSince,
  startAssignmentSync,
} from "@rakazo/db";
import { z } from "zod";
import { loadSchoolSites, schoolSiteRefs } from "./assignment-sync.js";
import type { ClassUpdateHooks } from "./class-updates/class-updates.js";
import { readAssignmentPage } from "./platforms/assignment-page.js";

/** What the sync tools need: the database, and a way to tell open dashboards to read again. */
export interface AssignmentToolDeps {
  prisma: Pick<
    PrismaClient,
    | "assignment"
    | "assignmentCourse"
    | "assignmentSync"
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

/** The run read this site, so it counts toward what the sync covered. */
async function siteRead(deps: AssignmentToolDeps, run: AssignmentSyncRun, site: AssignmentSiteRef) {
  await claimSync(deps, run);
  try {
    await recordAssignmentSiteRead(deps.prisma, run.owner, site);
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
    if (site && readingsFromItems([raw], site).readings.length) read.set(site.host, site);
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
  const { readings, rejected } = readingsFromItems(items, site);
  const saved = await save(deps, run, readings);
  if (readings.length) await siteRead(deps, run, site);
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
  const site = platformForPage(page.url, await loadSchoolSites(deps.prisma, run.owner));
  if (!site) return { error: NOT_A_SCHOOL_SITE };
  const result = await readAssignmentPage({
    html: page.html,
    url: page.url,
    now: new Date(),
    timeZone,
    savedAs: site.platform,
  });
  if (!result) return { error: NO_READER };
  const readings = result.readings.map((reading) => {
    const url = reading.url ? assignmentDeepLink(reading.url, site.host) : undefined;
    return { ...reading, url };
  });
  const saved = readings.length ? await save(deps, run, readings) : { added: 0, updated: 0 };
  await siteRead(deps, run, site);
  // The page browser's note, such as a page cut short: assignments after the cut were not read.
  const warnings = page.note ? [...result.warnings, page.note] : result.warnings;
  return {
    platform: result.platform,
    ...saved,
    ...(warnings.length ? { warnings } : {}),
  };
}

const ReportSchema = z.object({
  outcome: z.enum(["done", "failed", "needs_sign_in"]),
  reason: z.string().trim().max(300).optional(),
});

/**
 * report_assignment_sync: how the sync ended, shown on the dashboard. The sites the run read
 * decide it (see finishAssignmentSyncCoverage); the bot's outcome only adds a sign-in wait.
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
  const expected = schoolSiteRefs(await loadSchoolSites(deps.prisma, run.owner));
  let result: { state: string; not_synced?: string[] };
  try {
    const { state, sites, since } = await finishAssignmentSyncCoverage(deps.prisma, run.owner, {
      expected,
      outcome,
      reason,
    });
    const missed = sites.filter((site) => !siteReadSince(site, since)).map((site) => site.host);
    result = { state, ...(state === "partial" ? { not_synced: missed } : {}) };
  } catch (error) {
    if (!(error instanceof JsonColumnMismatchError)) throw error;
    reportJsonColumnOnce("Assignment sync sites unreadable; kept the bot's outcome", error.row);
    await finishAssignmentSync(deps.prisma, run.owner, { state: outcome, reason });
    result = { state: outcome };
  }
  await deps.changed();
  await deps.classUpdates?.syncEnded(run.owner);
  return { ok: true, ...result };
}
