import { describe, expect, it, vi } from "vitest";
import { assignmentSyncStatus, SYNC_STOPPED_REASON } from "./assignment-sync.js";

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
