import type { BackgroundJob } from "@rakazo/adapter-kit";
import { describe, expect, it, vi } from "vitest";
import type { ClassUpdateDeps } from "./class-notice.js";
import { CLASS_UPDATES_BACKUP_MS, classUpdateHooks } from "./class-updates.js";

const owner = { spaceId: "space-1", userId: "student-1" };
const NOW = new Date("2026-12-07T15:00:00.000Z");

function hookDeps(transaction: () => Promise<unknown>) {
  const enqueue = vi.fn(async (_job: BackgroundJob) => undefined);
  const deps = {
    prisma: { $transaction: vi.fn(transaction) },
    jobs: { enqueue },
    now: () => NOW,
  } as unknown as ClassUpdateDeps;
  return { deps, enqueue };
}

describe("classUpdateHooks", () => {
  it("queues the backup past the sync's quiet time when it saves", async () => {
    const { deps, enqueue } = hookDeps(async () => []);
    await classUpdateHooks(deps).saved(owner);
    expect(enqueue).toHaveBeenCalledWith(
      expect.objectContaining({
        name: "assignments.class-updates",
        payload: owner,
        availableAt: new Date(NOW.getTime() + CLASS_UPDATES_BACKUP_MS),
      }),
    );
  });

  it("never fails the sync: an update that fails is left to the queue, due now", async () => {
    const { deps, enqueue } = hookDeps(async () => {
      throw new Error("database unavailable");
    });
    await expect(classUpdateHooks(deps).syncEnded(owner)).resolves.toBeUndefined();
    expect(enqueue).toHaveBeenCalledWith(
      expect.objectContaining({ name: "assignments.class-updates", availableAt: NOW }),
    );
  });
});
