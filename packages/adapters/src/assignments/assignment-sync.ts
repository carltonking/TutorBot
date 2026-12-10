import type {
  Assignment,
  AssignmentCourse,
  AssignmentPlatformId,
  AssignmentPriority,
  AssignmentStatus,
  AssignmentSyncStatus,
  AssignmentType,
  SchoolSite,
} from "@rakazo/contracts";
import {
  BotSecretAuth,
  COLLEGE_COUNSELOR_SPAWN_KEY,
  isCompletedAssignmentStatus,
  AssignmentPlatformId as PlatformIdSchema,
  AssignmentPriority as PrioritySchema,
  AssignmentStatus as StatusSchema,
  AssignmentType as TypeSchema,
} from "@rakazo/contracts";
import {
  ASSIGNMENT_SYNC_ANNOUNCEMENTS_PROMPT,
  ASSIGNMENT_SYNC_DEFAULT_RUNS_PER_DAY,
  ASSIGNMENT_SYNC_ROUTINE_NAME,
  ASSIGNMENT_SYNC_ROUTINE_PROMPT,
  ASSIGNMENT_SYNC_RUN_COST_USD,
  assignmentPlatformName,
  assignmentSyncCostRisePrompt,
  assignmentSyncDailyCost,
  assignmentSyncGradeWeightsPrompt,
  assignmentSyncScheduleCostPrompt,
  courseGrade,
  isOneShotRoutineCron,
  nextCronDate,
  syncSiteFor,
  withoutLinkSecrets,
} from "@rakazo/core";
import type { AssignmentOwner, AssignmentSiteRef, PrismaClient, StoredSyncSite } from "@rakazo/db";
import {
  AssignmentSyncSites,
  coursesWithoutGradeWeights,
  getAssignmentSync,
  listAssignments,
  lockAssignmentSync,
  readJsonColumn,
  siteReadSince,
  storedGradeWeights,
} from "@rakazo/db";
import {
  savedSchoolSite,
  schoolSite,
  usableVaultFields,
  vaultFields,
} from "../secrets/vault/vault-access.js";

/** A run still at work: anything else has ended, whether or not it reported. */
const LIVE_RUN_STATUSES = new Set(["queued", "leased", "running", "waiting_input"]);

/** Opening the dashboard starts a sync when none has started for this long. */
export const AUTO_SYNC_AFTER_MS = 30 * 60_000;

/** How long Sync now may take to start the Counselor's run after marking the sync running. */
const SYNC_START_MS = 2 * 60_000;

export const SYNC_STOPPED_REASON = "The sync stopped before it finished. Try Sync now again.";
export const SYNC_SIGN_IN_REASON =
  "A school site is waiting for you to sign in. Open the Counselor to finish.";

/**
 * The student's saved school sites, the only places a sync reads assignments from besides the
 * homework platforms every school shares. Read from the vault the Space uses, as bots read it.
 */
export async function loadSchoolSites(
  prisma: Pick<PrismaClient, "vaultCredential" | "spaceSettingOverride">,
  owner: AssignmentOwner,
): Promise<SavedSchoolSite[]> {
  const rows = await prisma.vaultCredential.findMany({
    where: { ...(await vaultFields(prisma, owner)), schoolPlatform: { not: null } },
    select: { ...schoolSite, name: true },
    orderBy: { createdAt: "asc" },
  });
  return rows.flatMap((row) => {
    const site = savedSchoolSite(row);
    return site ? [{ ...site, login: row.name }] : [];
  });
}

/** A saved school site and the name of the Vault login it was saved with. */
export type SavedSchoolSite = SchoolSite & { login: string };

/**
 * The saved school sites as the sync counts them: each the site `syncSiteFor` names, as reads
 * are counted, so a site saved at a login page or another host of its platform still counts.
 */
export function schoolSiteRefs(sites: readonly SchoolSite[]): AssignmentSiteRef[] {
  const refs: AssignmentSiteRef[] = [];
  for (const site of sites) {
    const ref = syncSiteFor(site.url, sites) ?? {
      host: new URL(site.url).hostname,
      platform: site.platform,
    };
    if (!refs.some((seen) => seen.host === ref.host)) refs.push(ref);
  }
  return refs;
}

/** What the student calls a site: its platform's name, or its address for another kind. */
function syncSiteName(site: StoredSyncSite): string {
  const platform = oneOf<AssignmentPlatformId>(PlatformIdSchema, site.platform, "other");
  return platform === "other" ? site.host.replace(/^www\./, "") : assignmentPlatformName(platform);
}

/** Whether a routine is the Counselor's assignment sync, whose runs fill the dashboard. */
export function isAssignmentSyncRoutine(
  routine: { name: string },
  bot: { spawnKey: string | null },
): boolean {
  return (
    routine.name === ASSIGNMENT_SYNC_ROUTINE_NAME && bot.spawnKey === COLLEGE_COUNSELOR_SPAWN_KEY
  );
}

/** How many times a schedule's crons fire in the day after `from`. */
export function cronRunsPerDay(crons: readonly string[], timezone: string, from: Date): number {
  const end = from.getTime() + 24 * 60 * 60_000;
  let runs = 0;
  for (const cron of crons) {
    if (isOneShotRoutineCron(cron)) continue;
    for (let at = nextCronDate(cron, from, timezone); at.getTime() <= end; runs++)
      at = nextCronDate(cron, at, timezone);
  }
  return runs;
}

/**
 * What a schedule tool tells the Counselor when it sets the sync to run more often than its
 * default: the daily cost, for the learner to hear before relying on it. Faster schedules are
 * allowed; the student decides.
 */
export function assignmentSyncCostNote(
  crons: readonly string[],
  timezone: string,
  from = new Date(),
  runCostUsd = ASSIGNMENT_SYNC_RUN_COST_USD,
): string | undefined {
  const runs = cronRunsPerDay(crons, timezone, from);
  if (runs <= ASSIGNMENT_SYNC_DEFAULT_RUNS_PER_DAY) return undefined;
  return `This runs the assignment sync about ${runs} times a day, about ${assignmentSyncDailyCost(runs, runCostUsd)} of model usage a day (every 2 hours is about ${assignmentSyncDailyCost(ASSIGNMENT_SYNC_DEFAULT_RUNS_PER_DAY, runCostUsd)}). Tell the learner this daily cost when you confirm the change.`;
}

/** The completed runs of the routine whose recorded usage gives its measured cost. */
const MEASURED_RUNS = 10;

/**
 * What one run of the sync routine costs, measured: the median model cost recorded for its last
 * completed runs. The constant until a run has recorded usage.
 */
export async function measuredSyncRunCost(
  prisma: Pick<PrismaClient, "run" | "usageRecord">,
  routineId: string,
): Promise<number> {
  const runs = await prisma.run.findMany({
    where: { routineId, status: "completed" },
    orderBy: { createdAt: "desc" },
    take: MEASURED_RUNS,
    select: { id: true },
  });
  if (!runs.length) return ASSIGNMENT_SYNC_RUN_COST_USD;
  const records = await prisma.usageRecord.findMany({
    where: { runId: { in: runs.map((run) => run.id) }, costUsd: { not: null } },
    select: { runId: true, costUsd: true },
  });
  const perRun = new Map<string, number>();
  for (const record of records)
    if (record.runId)
      perRun.set(record.runId, (perRun.get(record.runId) ?? 0) + (record.costUsd ?? 0));
  const costs = [...perRun.values()].filter((cost) => cost > 0).sort((a, b) => a - b);
  if (!costs.length) return ASSIGNMENT_SYNC_RUN_COST_USD;
  const middle = Math.floor(costs.length / 2);
  return costs.length % 2 ? costs[middle]! : (costs[middle - 1]! + costs[middle]!) / 2;
}

/**
 * Records what the student heard this schedule costs a day, so neither the schedule tool nor a
 * scheduled run tells them again until the schedule changes or the cost rises well above it.
 */
export async function noteAssignmentSyncCost(
  prisma: Pick<PrismaClient, "assignmentSync">,
  owner: AssignmentOwner,
  runsPerDay: number,
  dailyUsd: number,
): Promise<void> {
  const noted = { costNotedRuns: runsPerDay, costNotedUsd: dailyUsd };
  await prisma.assignmentSync.upsert({
    where: { spaceId_userId: owner },
    create: { ...owner, ...noted },
    update: noted,
  });
}

/** How many times the figure the student heard the measured daily cost must reach to be told again. */
export const SYNC_COST_RISE_RETOLD = 1.5;

/**
 * The daily cost the student last heard for this schedule: the figure noted with it, or, for a
 * schedule noted without one or never noted, the estimate the Counselor quotes for it.
 */
function toldDailyCost(
  row: { costNotedRuns: number | null; costNotedUsd: number | null } | null,
  runsPerDay: number,
): number {
  return row?.costNotedRuns === runsPerDay && row.costNotedUsd != null
    ? row.costNotedUsd
    : runsPerDay * ASSIGNMENT_SYNC_RUN_COST_USD;
}

/**
 * What a scheduled sync run adds to its task once: the daily cost of a schedule that runs more
 * often than the default and whose cost the student has not heard, such as one set before the
 * schedule tool gave costs; or the cost again once the measured runs cost half as much again as
 * the figure the student last heard. Empty otherwise.
 */
export async function assignmentSyncCostReminder(
  tx: Pick<PrismaClient, "assignmentSync" | "run" | "usageRecord">,
  owner: AssignmentOwner,
  routine: { id: string; crons: readonly string[]; timezone: string },
  from = new Date(),
): Promise<SyncNotes> {
  const runs = cronRunsPerDay(routine.crons, routine.timezone, from);
  if (!runs) return NO_SYNC_NOTE;
  const row = await getAssignmentSync(tx, owner);
  const unheard = runs > ASSIGNMENT_SYNC_DEFAULT_RUNS_PER_DAY && row?.costNotedRuns !== runs;
  const runCost = await measuredSyncRunCost(tx, routine.id);
  const told = toldDailyCost(row, runs);
  const daily = runs * runCost;
  if (!unheard && daily < told * SYNC_COST_RISE_RETOLD) return NO_SYNC_NOTE;
  // Told once the run that carries it posts a message (recordSyncCostHeard), not when it is queued.
  return {
    note: unheard
      ? assignmentSyncScheduleCostPrompt(runs, runCost)
      : assignmentSyncCostRisePrompt(runs, runCost, told),
    pending: { pendingCostRuns: runs, pendingCostUsd: daily },
  };
}

/** How often a sync run is asked to read every course's announcements. */
export const ANNOUNCEMENTS_EVERY_MS = 4 * 60 * 60_000;

/**
 * What a sync run adds to its task to read course announcements: asked every few hours, not left
 * to the run, and not every run, since each news page is one more page in the run's context.
 * Recorded as asked once the run reports (holdSyncNotes, recordSyncNotesHeard). Empty when a run was asked within that time.
 */
export async function assignmentSyncAnnouncementsNote(
  tx: Pick<PrismaClient, "assignmentSync">,
  owner: AssignmentOwner,
  now = new Date(),
): Promise<SyncNotes> {
  const asked = (await getAssignmentSync(tx, owner))?.announcementsAskedAt;
  if (asked && now.getTime() - asked.getTime() < ANNOUNCEMENTS_EVERY_MS) return NO_SYNC_NOTE;
  return {
    note: ASSIGNMENT_SYNC_ANNOUNCEMENTS_PROMPT,
    pending: { pendingAnnouncementsAt: now },
  };
}

/**
 * What a sync run adds to its task to read the syllabus of each course without grade weights.
 * Asked until the course's weights are saved, with no categories when its syllabus gives none.
 */
export async function assignmentSyncGradeWeightsNote(
  tx: Pick<PrismaClient, "assignmentCourse">,
  owner: AssignmentOwner,
): Promise<string> {
  const courses = await coursesWithoutGradeWeights(tx, owner);
  return courses.length ? assignmentSyncGradeWeightsPrompt(courses) : "";
}

/** A note a queued run's task carries, and what to record as told once that run reports. */
export interface SyncNotes {
  note: string;
  pending: {
    pendingCostRuns?: number;
    pendingCostUsd?: number;
    pendingAnnouncementsAt?: Date;
  };
}
const NO_SYNC_NOTE: SyncNotes = { note: "", pending: {} };

/**
 * Keeps the notes the queued run carries as owed until that run reports. Call it after the run is
 * marked started, which clears notes an earlier run held.
 */
export async function holdSyncNotes(
  tx: Pick<PrismaClient, "assignmentSync">,
  owner: AssignmentOwner,
  pending: SyncNotes["pending"],
): Promise<void> {
  if (!Object.keys(pending).length) return;
  await tx.assignmentSync.upsert({
    where: { spaceId_userId: owner },
    create: { ...owner, ...pending },
    update: pending,
  });
}

/**
 * The run that carried the announcements ask reported, so it was asked: records that. A run that
 * fails never gets here, so the ask stays owed and the next run carries it again. A report from a
 * run other than the one holding the ask leaves it. The cost note is not recorded here: reporting
 * is not telling, see recordSyncCostHeard.
 */
export async function recordSyncNotesHeard(
  prisma: Pick<PrismaClient, "$transaction">,
  owner: AssignmentOwner,
  runId: string,
): Promise<void> {
  await prisma.$transaction(async (tx) => {
    const row = await tx.assignmentSync.findUnique({ where: { spaceId_userId: owner } });
    if (!row || row.runId !== runId || !row.pendingAnnouncementsAt) return;
    await tx.assignmentSync.update({
      where: { spaceId_userId: owner },
      data: { announcementsAskedAt: row.pendingAnnouncementsAt, pendingAnnouncementsAt: null },
    });
  });
}

/**
 * The run that carried the cost note finished and posted a message to the student, so they have
 * heard it: records the cost as told. A run that posted nothing (it reported, or failed, or kept
 * quiet) leaves the note owed, and the next run carries it again. A run other than the one holding
 * the note leaves it.
 */
export async function recordSyncCostHeard(
  prisma: Pick<PrismaClient, "$transaction">,
  owner: AssignmentOwner,
  runId: string,
): Promise<void> {
  await prisma.$transaction(async (tx) => {
    const row = await tx.assignmentSync.findUnique({ where: { spaceId_userId: owner } });
    if (!row || row.runId !== runId || row.pendingCostRuns == null) return;
    await tx.assignmentSync.update({
      where: { spaceId_userId: owner },
      data: {
        costNotedRuns: row.pendingCostRuns,
        costNotedUsd: row.pendingCostUsd,
        pendingCostRuns: null,
        pendingCostUsd: null,
      },
    });
  });
}

/**
 * The sync routine's prompt as this release writes it. A routine stores its prompt when created,
 * so a scheduled run brings an older one up to date before it runs.
 */
export async function currentAssignmentSyncPrompt(
  tx: Pick<PrismaClient, "routine">,
  routineId: string,
  stored: string,
): Promise<string> {
  if (stored === ASSIGNMENT_SYNC_ROUTINE_PROMPT) return stored;
  await tx.routine.update({
    where: { id: routineId },
    data: { prompt: ASSIGNMENT_SYNC_ROUTINE_PROMPT },
  });
  return ASSIGNMENT_SYNC_ROUTINE_PROMPT;
}

type SyncRow = NonNullable<Awaited<ReturnType<typeof getAssignmentSync>>>;

/**
 * Where a sync marked running really is: still at work, waiting for the student's sign-in, or
 * stopped because its run ended without reporting (or never got one).
 */
async function runningSyncState(
  prisma: Pick<PrismaClient, "run">,
  owner: AssignmentOwner,
  row: SyncRow,
): Promise<"running" | "needs_sign_in" | "stopped"> {
  if (!row.runId) {
    // Sync now marks the sync running before it starts the Counselor's run. A sync still
    // without a run a while later never got one (the server stopped in between): it is over.
    const claimedAt = row.startedAt?.getTime() ?? 0;
    return Date.now() - claimedAt > SYNC_START_MS ? "stopped" : "running";
  }
  const run = await prisma.run.findFirst({
    where: { id: row.runId, spaceId: owner.spaceId },
    select: { status: true },
  });
  if (run?.status === "waiting_takeover") return "needs_sign_in";
  return run && LIVE_RUN_STATUSES.has(run.status) ? "running" : "stopped";
}

/**
 * Whether a sync is already at work for the student, decided under the student's sync lock, so a
 * scheduled run never starts beside Sync now's on the same browser. Call it inside the
 * transaction that creates the new run.
 */
export async function assignmentSyncBusy(
  tx: Pick<PrismaClient, "assignmentSync" | "run" | "$executeRaw">,
  owner: AssignmentOwner,
): Promise<boolean> {
  await lockAssignmentSync(tx, owner);
  const row = await getAssignmentSync(tx, owner);
  if (row?.state !== "running") return false;
  return (await runningSyncState(tx, owner, row)) !== "stopped";
}

/**
 * Whether the sync has a login to sign in with: any login in the Vault the Counselor's runs may
 * use, saved as a school site or by the Counselor in chat. Read as the Counselor's runs read it,
 * so a login blocked or chosen for other bots doesn't count. Without a Counselor, the owner's view.
 */
export async function hasSyncLogin(
  prisma: Pick<PrismaClient, "vaultCredential" | "spaceSettingOverride">,
  owner: AssignmentOwner,
  counselorId: string | undefined,
): Promise<boolean> {
  const rows = await prisma.vaultCredential.findMany({
    where: await usableVaultFields(prisma, { ...owner, botId: counselorId }),
    select: { auth: true },
  });
  return rows.some((row) => BotSecretAuth.safeParse(row.auth).data?.type === "login");
}

/**
 * Whether opening the dashboard should start a sync: none is at work or waiting for the student,
 * and none started in the last half hour.
 */
export function autoSyncDue(sync: AssignmentSyncStatus, now = Date.now()): boolean {
  if (sync.state === "running" || sync.state === "needs_sign_in") return false;
  if (!sync.startedAt) return true;
  return now - Date.parse(sync.startedAt) > AUTO_SYNC_AFTER_MS;
}

/** The Space's Counselor, the bot that runs the sync, when the student has one. */
export function findCounselor(prisma: Pick<PrismaClient, "bot">, owner: AssignmentOwner) {
  return prisma.bot.findFirst({
    where: {
      spaceId: owner.spaceId,
      userId: owner.userId,
      spawnKey: COLLEGE_COUNSELOR_SPAWN_KEY,
      archivedAt: null,
    },
    select: { id: true },
  });
}

/**
 * Where the sync is, as the dashboard shows it. A sync whose run has ended without reporting
 * reads as stopped, and one whose run waits for the student's sign-in (Duo, a login, a CAPTCHA)
 * reads as needing sign-in, so the dashboard never shows "running" for work that isn't.
 */
export async function assignmentSyncStatus(
  prisma: Pick<
    PrismaClient,
    "assignmentSync" | "run" | "bot" | "vaultCredential" | "spaceSettingOverride"
  >,
  owner: AssignmentOwner,
): Promise<AssignmentSyncStatus> {
  const [row, counselor] = await Promise.all([
    getAssignmentSync(prisma, owner),
    findCounselor(prisma, owner),
  ]);
  const hasLogin = await hasSyncLogin(prisma, owner, counselor?.id);
  let state = (row?.state ?? "never") as AssignmentSyncStatus["state"];
  let reason = row?.reason ?? null;
  if (row && state === "running") {
    const running = await runningSyncState(prisma, owner, row);
    if (running === "needs_sign_in") {
      state = "needs_sign_in";
      reason = SYNC_SIGN_IN_REASON;
    } else if (running === "stopped") {
      state = "failed";
      reason = SYNC_STOPPED_REASON;
    }
  }
  // A list in a shape this release can't read shows no sites rather than failing the dashboard.
  const stored = row
    ? readJsonColumn(
        AssignmentSyncSites,
        row.sites ?? [],
        { table: "assignment_syncs", column: "sites", id: row.id },
        { fallback: [] },
      )
    : [];
  const since = row?.startedAt ?? null;
  // A site read without some of its courses lists those courses as not synced, each by name.
  const sites = stored.flatMap((site) => [
    {
      name: syncSiteName(site),
      lastSyncedAt: site.lastSyncedAt,
      synced: siteReadSince(site, since),
    },
    ...(siteReadSince(site, since) ? (site.missed ?? []) : []).map((course) => ({
      name: course.name,
      lastSyncedAt: course.lastSyncedAt,
      synced: false,
    })),
  ]);
  const reads = sites.flatMap((site) => (site.lastSyncedAt ? [site.lastSyncedAt] : []));
  // "Last synced" is when every site was last read, so a site left behind holds it back.
  const lastSyncedAt = reads.length
    ? reads.reduce((oldest, read) => (Date.parse(read) < Date.parse(oldest) ? read : oldest))
    : (row?.lastSyncedAt?.toISOString() ?? null);
  return {
    state,
    reason,
    startedAt: row?.startedAt?.toISOString() ?? null,
    lastSyncedAt,
    sites,
    hasSchoolSites: hasLogin,
    counselorBotId: counselor?.id ?? null,
  };
}

/** A stored value as one of the contract's values, or the given default for anything else. */
function oneOf<T extends string>(
  schema: { safeParse(v: unknown): { data?: T } },
  value: string,
  fallback: T,
): T {
  return schema.safeParse(value).data ?? fallback;
}

type AssignmentRow = Awaited<ReturnType<typeof listAssignments>>["assignments"][number];
type CourseRow = Awaited<ReturnType<typeof listAssignments>>["courses"][number];

export function assignmentView(row: AssignmentRow): Assignment {
  const platform = oneOf<AssignmentPlatformId>(PlatformIdSchema, row.platform, "other");
  const status = oneOf<AssignmentStatus>(StatusSchema, row.status, "unknown");
  return {
    id: row.id,
    courseId: row.courseId,
    platform,
    platformName: assignmentPlatformName(platform),
    title: row.title,
    type: oneOf<AssignmentType>(TypeSchema, row.type, "other"),
    dueAt: row.dueAt?.toISOString() ?? null,
    status,
    completed: row.done || isCompletedAssignmentStatus(status),
    score: row.score,
    points: row.points,
    url: row.url && withoutLinkSecrets(row.url),
    firstSeenAt: row.firstSeenAt.toISOString(),
    lastSeenAt: row.lastSeenAt.toISOString(),
    lastSyncedAt: row.lastSyncedAt.toISOString(),
    estimatedMinutes: row.estimatedMinutes,
    priority: oneOf<AssignmentPriority>(PrioritySchema, row.priority, "auto"),
    notes: row.notes,
    done: row.done,
  };
}

/**
 * A course card: its platforms are the ones its assignments came from, and its grade is weighted
 * as its syllabus says.
 */
export function courseView(row: CourseRow, assignments: readonly Assignment[]): AssignmentCourse {
  const work = assignments.filter((a) => a.courseId === row.id);
  const platforms = [...new Set(work.map((a) => a.platform))];
  return {
    id: row.id,
    name: row.name,
    code: row.code,
    term: row.term,
    platforms: platforms.map((id) => ({ id, name: assignmentPlatformName(id) })),
    grade: courseGrade(storedGradeWeights(row), work),
  };
}

/** Everything the dashboard shows for one student. */
export async function assignmentDashboard(
  prisma: Parameters<typeof assignmentSyncStatus>[0] &
    Pick<PrismaClient, "assignment" | "assignmentCourse">,
  owner: AssignmentOwner,
) {
  const [{ courses, assignments }, sync] = await Promise.all([
    listAssignments(prisma, owner),
    assignmentSyncStatus(prisma, owner),
  ]);
  const views = assignments.map(assignmentView);
  return {
    courses: courses.map((course) => courseView(course, views)),
    assignments: views,
    sync,
  };
}
