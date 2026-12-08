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
import { assignmentPlatformName } from "@rakazo/core";
import type { AssignmentOwner, PrismaClient } from "@rakazo/db";
import { getAssignmentSync, listAssignments } from "@rakazo/db";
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
): Promise<SchoolSite[]> {
  const rows = await prisma.vaultCredential.findMany({
    where: { ...(await vaultFields(prisma, owner)), schoolPlatform: { not: null } },
    select: schoolSite,
    orderBy: { createdAt: "asc" },
  });
  return rows.flatMap((row) => {
    const site = savedSchoolSite(row);
    return site ? [site] : [];
  });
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
  if (row && state === "running" && !row.runId) {
    // Sync now marks the sync running before it starts the Counselor's run. A sync still
    // without a run a while later never got one (the server stopped in between): it is over.
    const claimedAt = row.startedAt?.getTime() ?? 0;
    if (Date.now() - claimedAt > SYNC_START_MS) {
      state = "failed";
      reason = SYNC_STOPPED_REASON;
    }
  } else if (row && state === "running" && row.runId) {
    const run = await prisma.run.findFirst({
      where: { id: row.runId, spaceId: owner.spaceId },
      select: { status: true },
    });
    if (run?.status === "waiting_takeover") {
      state = "needs_sign_in";
      reason = SYNC_SIGN_IN_REASON;
    } else if (!run || !LIVE_RUN_STATUSES.has(run.status)) {
      state = "failed";
      reason = SYNC_STOPPED_REASON;
    }
  }
  return {
    state,
    reason,
    startedAt: row?.startedAt?.toISOString() ?? null,
    lastSyncedAt: row?.lastSyncedAt?.toISOString() ?? null,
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
    completed: isCompletedAssignmentStatus(status),
    score: row.score,
    points: row.points,
    url: row.url,
    firstSeenAt: row.firstSeenAt.toISOString(),
    lastSeenAt: row.lastSeenAt.toISOString(),
    lastSyncedAt: row.lastSyncedAt.toISOString(),
    estimatedMinutes: row.estimatedMinutes,
    priority: oneOf<AssignmentPriority>(PrioritySchema, row.priority, "auto"),
    notes: row.notes,
  };
}

/** A course card: its platforms are the ones its assignments came from. */
export function courseView(row: CourseRow, assignments: readonly Assignment[]): AssignmentCourse {
  const platforms = [
    ...new Set(assignments.filter((a) => a.courseId === row.id).map((a) => a.platform)),
  ];
  return {
    id: row.id,
    name: row.name,
    code: row.code,
    term: row.term,
    platforms: platforms.map((id) => ({ id, name: assignmentPlatformName(id) })),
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
  return { courses: courses.map((course) => courseView(course, views)), assignments: views, sync };
}
