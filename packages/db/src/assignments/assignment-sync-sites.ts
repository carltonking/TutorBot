import { z } from "zod";
import type { PrismaClient } from "../database/client.js";
import { readJsonColumn } from "../database/json-column.js";
import type { AssignmentOwner } from "./assignments.js";

/**
 * `assignment_syncs.sites`: each site the sync covers and when a run last read it. A read is a
 * page a platform reader took, or a save of at least one assignment from the site.
 */
export const AssignmentSyncSites = z.array(
  z.object({
    host: z.string(),
    platform: z.string(),
    lastSyncedAt: z.string().datetime().nullable(),
  }),
);
export type StoredSyncSite = z.infer<typeof AssignmentSyncSites>[number];

/** A site by its host and platform id, as `platformForPage` names it. */
export type AssignmentSiteRef = Pick<StoredSyncSite, "host" | "platform">;

/** How a sync ended once its coverage is counted. */
export type AssignmentCoverageState = "done" | "partial" | "failed" | "needs_sign_in";

type SyncTx = Pick<PrismaClient, "assignmentSync" | "$executeRaw">;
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

/** The run read this site: the sync row was claimed first, so it exists. */
export async function recordAssignmentSiteRead<Tx extends SyncTx>(
  prisma: Transactor<Tx>,
  owner: AssignmentOwner,
  site: AssignmentSiteRef,
  now: Date = new Date(),
): Promise<void> {
  await prisma.$transaction(async (tx) => {
    await lockAssignmentSync(tx, owner);
    const row = await tx.assignmentSync.findUnique({
      where: { spaceId_userId: owner },
      select: { id: true, sites: true },
    });
    if (!row) return;
    const sites = storedAssignmentSyncSites(row).filter((entry) => entry.host !== site.host);
    sites.push({ host: site.host, platform: site.platform, lastSyncedAt: now.toISOString() });
    await tx.assignmentSync.update({ where: { id: row.id }, data: { sites } });
  });
}

/**
 * Ends the sync with the state its coverage shows: done when the run read every expected site
 * (the saved school sites, plus each homework platform it read), partial when it read some, and
 * failed when it read none. The bot's own outcome only adds a site waiting for the student's
 * sign-in, and its reason is kept only when its outcome agrees. The row keeps the expected sites,
 * each with its last read, for the dashboard to name the rest.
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
): Promise<{ state: AssignmentCoverageState; sites: StoredSyncSite[]; since: Date | null }> {
  return prisma.$transaction(async (tx) => {
    await lockAssignmentSync(tx, owner);
    const row = await tx.assignmentSync.findUnique({
      where: { spaceId_userId: owner },
      select: { id: true, sites: true, startedAt: true },
    });
    const stored = row ? storedAssignmentSyncSites(row) : [];
    const since = row?.startedAt ?? null;
    const expected = new Set(report.expected.map((site) => site.host));
    const sites = [
      ...report.expected.map((site) => ({
        ...site,
        lastSyncedAt: stored.find((entry) => entry.host === site.host)?.lastSyncedAt ?? null,
      })),
      ...stored.filter((entry) => !expected.has(entry.host) && siteReadSince(entry, since)),
    ];
    const read = sites.filter((site) => siteReadSince(site, since)).length;
    const covered = !read ? "failed" : read === sites.length ? "done" : "partial";
    const state = report.outcome === "needs_sign_in" ? report.outcome : covered;
    const reason = report.outcome === state ? report.reason : null;
    const data = { state, reason, finishedAt: now, sites };
    await tx.assignmentSync.upsert({
      where: { spaceId_userId: owner },
      create: { ...owner, ...data },
      update: data,
    });
    return { state, sites, since };
  });
}
