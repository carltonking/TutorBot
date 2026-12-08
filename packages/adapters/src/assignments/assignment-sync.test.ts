import { describe, expect, it, vi } from "vitest";
import type { AssignmentSyncStatus } from "@rakazo/contracts";
import {
  AUTO_SYNC_AFTER_MS,
  assignmentSyncStatus,
  autoSyncDue,
  SYNC_STOPPED_REASON,
} from "./assignment-sync.js";

const owner = { spaceId: "space-1", userId: "student-1" };

/** The tables the sync status reads, with the student's sync row as given. */
function fakePrisma(row: { state: string; runId: string | null; startedAt: Date }) {
  return {
    assignmentSync: {
      findUnique: vi.fn().mockResolvedValue({ ...row, reason: null, lastSyncedAt: null }),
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
});

describe("autoSyncDue", () => {
  const now = Date.parse("2026-12-08T15:00:00.000Z");
  const sync = (state: AssignmentSyncStatus["state"], startedAgoMs: number | null) =>
    ({
      state,
      reason: null,
      startedAt: startedAgoMs === null ? null : new Date(now - startedAgoMs).toISOString(),
      lastSyncedAt: null,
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
