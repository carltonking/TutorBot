import type { AssignmentSyncStatus } from "@rakazo/contracts";
import { describe, expect, it, vi } from "vitest";
import {
  AUTO_SYNC_AFTER_MS,
  assignmentSyncStatus,
  autoSyncDue,
  SYNC_STOPPED_REASON,
} from "./assignment-sync.js";

const owner = { spaceId: "space-1", userId: "student-1" };

/** The tables the sync status reads, with the student's sync row as given. */
function fakePrisma(row: {
  state: string;
  runId: string | null;
  startedAt: Date;
  sites?: unknown;
  lastSyncedAt?: Date;
}) {
  return {
    assignmentSync: {
      findUnique: vi
        .fn()
        .mockResolvedValue({ id: "sync-1", reason: null, lastSyncedAt: null, ...row }),
    },
    run: { findFirst: vi.fn().mockResolvedValue(null) },
    bot: { findFirst: vi.fn().mockResolvedValue({ id: "counselor-1" }) },
    vaultCredential: { findMany: vi.fn().mockResolvedValue([]) },
    spaceSettingOverride: { findUnique: vi.fn().mockResolvedValue(null) },
  } as unknown as Parameters<typeof assignmentSyncStatus>[0];
}

describe("assignmentSyncStatus", () => {
  it("shows a sync Sync now just marked running, before its run exists, as running", async () => {
    const prisma = fakePrisma({ state: "running", runId: null, startedAt: new Date() });
    await expect(assignmentSyncStatus(prisma, owner)).resolves.toMatchObject({ state: "running" });
  });

  it("shows a sync that never got its run as stopped instead of running forever", async () => {
    const startedAt = new Date(Date.now() - 10 * 60_000);
    const prisma = fakePrisma({ state: "running", runId: null, startedAt });
    await expect(assignmentSyncStatus(prisma, owner)).resolves.toMatchObject({
      state: "failed",
      reason: SYNC_STOPPED_REASON,
    });
  });

  it("shows a scheduled sync whose run failed before reporting as stopped", async () => {
    const prisma = fakePrisma({ state: "running", runId: "run-1", startedAt: new Date() });
    vi.mocked(prisma.run.findFirst).mockResolvedValue({ status: "failed" } as never);
    await expect(assignmentSyncStatus(prisma, owner)).resolves.toMatchObject({
      state: "failed",
      reason: SYNC_STOPPED_REASON,
    });
  });

  it("dates Last synced from the site read longest ago, and says which sites the last sync read", async () => {
    const startedAt = new Date("2026-12-09T19:25:00.000Z");
    const prisma = fakePrisma({
      state: "partial",
      runId: "run-1",
      startedAt,
      // Saved whenever any one site saved; it no longer stands for the whole dashboard.
      lastSyncedAt: new Date("2026-12-09T19:30:00.000Z"),
      sites: [
        {
          host: "gradescope.com",
          platform: "gradescope",
          lastSyncedAt: "2026-12-09T19:30:00.000Z",
        },
        {
          host: "lms.example.edu",
          platform: "brightspace",
          lastSyncedAt: "2026-12-08T22:25:00.000Z",
        },
        { host: "www.school.example", platform: "other", lastSyncedAt: null },
      ],
    });
    await expect(assignmentSyncStatus(prisma, owner)).resolves.toMatchObject({
      state: "partial",
      lastSyncedAt: "2026-12-08T22:25:00.000Z",
      sites: [
        { name: "Gradescope", lastSyncedAt: "2026-12-09T19:30:00.000Z", synced: true },
        { name: "Brightspace", lastSyncedAt: "2026-12-08T22:25:00.000Z", synced: false },
        { name: "school.example", lastSyncedAt: null, synced: false },
      ],
    });
  });

  it("names each course the last sync missed on a site it read", async () => {
    const startedAt = new Date("2026-12-09T19:25:00.000Z");
    const prisma = fakePrisma({
      state: "partial",
      runId: "run-1",
      startedAt,
      sites: [
        {
          host: "gradescope.com",
          platform: "gradescope",
          lastSyncedAt: "2026-12-09T19:30:00.000Z",
          missed: [{ name: "Discrete Mathematics", lastSyncedAt: "2026-12-02T10:00:00.000Z" }],
        },
      ],
    });
    await expect(assignmentSyncStatus(prisma, owner)).resolves.toMatchObject({
      lastSyncedAt: "2026-12-02T10:00:00.000Z",
      sites: [
        { name: "Gradescope", synced: true },
        { name: "Discrete Mathematics", lastSyncedAt: "2026-12-02T10:00:00.000Z", synced: false },
      ],
    });
  });
});

describe("autoSyncDue", () => {
  const now = Date.parse("2026-12-08T15:00:00.000Z");
  const sync = (state: AssignmentSyncStatus["state"], startedAgoMs: number | null) =>
    ({
      state,
      reason: null,
      startedAt: startedAgoMs === null ? null : new Date(now - startedAgoMs).toISOString(),
      lastSyncedAt: null,
      sites: [],
      hasSchoolSites: true,
      counselorBotId: "counselor-1",
    }) satisfies AssignmentSyncStatus;

  it("starts a sync that never ran", () => {
    expect(autoSyncDue(sync("never", null), now)).toBe(true);
  });

  it("waits half an hour after the last sync started before starting another", () => {
    expect(autoSyncDue(sync("done", AUTO_SYNC_AFTER_MS - 60_000), now)).toBe(false);
    expect(autoSyncDue(sync("failed", AUTO_SYNC_AFTER_MS + 60_000), now)).toBe(true);
  });

  it("leaves a sync at work or waiting for the student's sign-in alone", () => {
    expect(autoSyncDue(sync("running", AUTO_SYNC_AFTER_MS * 4), now)).toBe(false);
    expect(autoSyncDue(sync("needs_sign_in", AUTO_SYNC_AFTER_MS * 4), now)).toBe(false);
  });
});
