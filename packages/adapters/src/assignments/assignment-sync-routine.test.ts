import { COLLEGE_COUNSELOR_SPAWN_KEY } from "@rakazo/contracts";
import {
  ASSIGNMENT_SYNC_ANNOUNCEMENTS_PROMPT,
  ASSIGNMENT_SYNC_ROUTINE_NAME,
  ASSIGNMENT_SYNC_ROUTINE_PROMPT,
  assignmentSyncCostRisePrompt,
  assignmentSyncGradeWeightsPrompt,
  assignmentSyncScheduleCostPrompt,
} from "@rakazo/core";
import { describe, expect, it, vi } from "vitest";
import { createRunExecutor } from "../runs/executor/executor.js";
import { ANNOUNCEMENTS_EVERY_MS } from "./assignment-sync.js";

/**
 * The Counselor's sync routine, due now, still holding a prompt an earlier release stored. Its
 * sync row last asked for announcements just now unless `sync` says otherwise.
 */
function scheduledSync(
  sync: {
    state: string;
    runId: string | null;
    costNotedRuns?: number;
    costNotedUsd?: number | null;
    announcementsAskedAt?: Date | null;
  } = { state: "never", runId: null },
  crons = ["0 */2 * * *"],
  /** The model cost each of the routine's completed runs recorded. */
  runCosts: number[] = [],
  /** The student's courses whose syllabus no sync has read for weights. */
  withoutWeights: string[] = [],
) {
  const scheduledAt = new Date(Date.now() - 1_000);
  const routine = {
    id: "routine-1",
    spaceId: "space-1",
    botId: "counselor-1",
    userId: "student-1",
    name: ASSIGNMENT_SYNC_ROUTINE_NAME,
    prompt: "An older sync prompt",
    crons,
    timezone: "UTC",
    active: true,
    nextRunAt: scheduledAt,
    watch: null,
  };
  const tx = {
    $queryRaw: vi.fn(async () => []),
    $executeRaw: vi.fn(async () => 1),
    space: { findUnique: vi.fn(async () => null) },
    computerExecutionLease: { findMany: vi.fn(async () => []) },
    computer: { findMany: vi.fn(async () => []) },
    routine: {
      updateMany: vi.fn(async () => ({ count: 1 })),
      update: vi.fn(async () => ({})),
      findUnique: vi.fn(async () => ({
        prompt: routine.prompt,
        modelProvider: null,
        modelId: null,
        thinkingLevel: null,
      })),
    },
    run: {
      // Sync now's run, still at work; no earlier tick of this timer is.
      findFirst: vi.fn(async ({ where }: { where: { id?: string } }) =>
        where.id === "sync-now-run" ? { status: "running" } : null,
      ),
      findMany: vi.fn(async ({ where }: { where: { status?: unknown } }) =>
        where.status === "completed" ? runCosts.map((_, index) => ({ id: `done-${index}` })) : [],
      ),
      findUnique: vi.fn(async () => null),
      create: vi.fn(async () => ({ id: "scheduled-run", taskId: "task-1" })),
    },
    usageRecord: {
      findMany: vi.fn(async () =>
        runCosts.map((costUsd, index) => ({ runId: `done-${index}`, costUsd })),
      ),
    },
    task: { create: vi.fn(async () => ({ id: "task-1" })) },
    assignmentCourse: { findMany: vi.fn(async () => withoutWeights.map((name) => ({ name }))) },
    assignmentSync: {
      findUnique: vi.fn(async () => ({
        announcementsAskedAt: new Date(),
        ...sync,
        startedAt: new Date(),
      })),
      upsert: vi.fn(async () => ({})),
    },
  };
  const prisma = {
    user: { findUnique: vi.fn(async () => null) },
    routine: { findUnique: vi.fn(async () => routine) },
    bot: {
      findUnique: vi.fn(async () => ({
        id: "counselor-1",
        spawnKey: COLLEGE_COUNSELOR_SPAWN_KEY,
        thread: { id: "thread-1" },
      })),
    },
    agentSkill: { findMany: vi.fn(async () => []) },
    $transaction: vi.fn(async (work: (client: unknown) => Promise<unknown>) => work(tx)),
  };
  const executor = createRunExecutor({
    prisma,
    jobs: { enqueue: vi.fn(async () => undefined), cancel: vi.fn(), close: vi.fn() },
    events: { append: vi.fn(), publishSpaceChange: vi.fn(async () => undefined) },
  } as unknown as Parameters<typeof createRunExecutor>[0]);
  return { wake: () => executor.wakeRoutine(routine.id, scheduledAt.toISOString()), tx };
}

describe("a scheduled assignment sync", () => {
  it("runs on this release's prompt and stores it, without waiting for the dashboard", async () => {
    const { wake, tx } = scheduledSync();
    await wake();
    expect(tx.routine.update).toHaveBeenCalledWith({
      where: { id: "routine-1" },
      data: { prompt: ASSIGNMENT_SYNC_ROUTINE_PROMPT },
    });
    expect(tx.task.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ prompt: ASSIGNMENT_SYNC_ROUTINE_PROMPT }),
    });
  });

  it("shows the sync running with its run from the moment the run is queued", async () => {
    const { wake, tx } = scheduledSync();
    await wake();
    expect(tx.assignmentSync.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        update: expect.objectContaining({ state: "running", runId: "scheduled-run" }),
      }),
    );
  });

  it("starts no second run while Sync now's run is still at work", async () => {
    const { wake, tx } = scheduledSync({ state: "running", runId: "sync-now-run" });
    await wake();
    expect(tx.run.create).not.toHaveBeenCalled();
    expect(tx.assignmentSync.upsert).not.toHaveBeenCalled();
  });

  it("asks for announcements when no run was asked in the last few hours, and holds the ask until the run reports", async () => {
    const askedAt = new Date(Date.now() - ANNOUNCEMENTS_EVERY_MS - 60_000);
    const { wake, tx } = scheduledSync({
      state: "done",
      runId: null,
      announcementsAskedAt: askedAt,
    });
    await wake();
    expect(tx.task.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        prompt: ASSIGNMENT_SYNC_ROUTINE_PROMPT + ASSIGNMENT_SYNC_ANNOUNCEMENTS_PROMPT,
      }),
    });
    expect(tx.assignmentSync.upsert).toHaveBeenCalledWith(
      expect.objectContaining({ update: { pendingAnnouncementsAt: expect.any(Date) } }),
    );
  });

  it("leaves announcements out of a run soon after one was asked for them", async () => {
    const askedAt = new Date(Date.now() - ANNOUNCEMENTS_EVERY_MS + 60_000);
    const { wake, tx } = scheduledSync({
      state: "done",
      runId: null,
      announcementsAskedAt: askedAt,
    });
    await wake();
    expect(tx.task.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ prompt: ASSIGNMENT_SYNC_ROUTINE_PROMPT }),
    });
  });

  it("tells the student once what a faster schedule set before costs were told costs a day", async () => {
    const { wake, tx } = scheduledSync(undefined, ["*/30 * * * *"]);
    await wake();
    expect(tx.task.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        prompt: ASSIGNMENT_SYNC_ROUTINE_PROMPT + assignmentSyncScheduleCostPrompt(48),
      }),
    });
    expect(tx.assignmentSync.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        update: { pendingCostRuns: 48, pendingCostUsd: expect.closeTo(48 * 0.23, 6) },
      }),
    );
  });

  it("tells the student again, with the figure they heard, once runs cost half as much again", async () => {
    // Told about $5.52 a day; the last runs cost $1.07, $1.28 and $1.44.
    const { wake, tx } = scheduledSync(
      { state: "done", runId: null, costNotedRuns: 48, costNotedUsd: 5.52 },
      ["*/30 * * * *"],
      [1.07, 1.28, 1.44],
    );
    await wake();
    expect(tx.task.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        prompt: ASSIGNMENT_SYNC_ROUTINE_PROMPT + assignmentSyncCostRisePrompt(48, 1.28, 5.52),
      }),
    });
    expect(tx.assignmentSync.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        update: { pendingCostRuns: 48, pendingCostUsd: expect.closeTo(48 * 1.28, 6) },
      }),
    );
  });

  it("compares a schedule noted before figures were kept with the estimate the Counselor quotes", async () => {
    const { wake, tx } = scheduledSync(
      { state: "done", runId: null, costNotedRuns: 48, costNotedUsd: null },
      ["*/30 * * * *"],
      [1.28],
    );
    await wake();
    expect(tx.task.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        prompt: ASSIGNMENT_SYNC_ROUTINE_PROMPT + assignmentSyncCostRisePrompt(48, 1.28, 48 * 0.23),
      }),
    });
  });

  it("says nothing when the measured cost is under half as much again as the figure heard", async () => {
    const { wake, tx } = scheduledSync(
      { state: "done", runId: null, costNotedRuns: 48, costNotedUsd: 10 },
      ["*/30 * * * *"],
      [0.3],
    );
    await wake();
    expect(tx.task.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ prompt: ASSIGNMENT_SYNC_ROUTINE_PROMPT }),
    });
    expect(tx.assignmentSync.upsert).not.toHaveBeenCalledWith(
      expect.objectContaining({ update: expect.objectContaining({ pendingCostRuns: 48 }) }),
    );
  });

  it("carries a cost note again on the next tick when the run that carried it failed", async () => {
    // The failed run held the note but never reported, so nothing was recorded as told.
    const { wake, tx } = scheduledSync({ state: "failed", runId: null }, ["*/30 * * * *"]);
    await wake();
    expect(tx.task.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        prompt: ASSIGNMENT_SYNC_ROUTINE_PROMPT + assignmentSyncScheduleCostPrompt(48),
      }),
    });
    expect(tx.assignmentSync.upsert).not.toHaveBeenCalledWith(
      expect.objectContaining({
        update: expect.objectContaining({ costNotedUsd: expect.anything() }),
      }),
    );
  });

  it("says nothing of a schedule's cost the student already heard", async () => {
    const { wake, tx } = scheduledSync({ state: "done", runId: null, costNotedRuns: 48 }, [
      "*/30 * * * *",
    ]);
    await wake();
    expect(tx.task.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ prompt: ASSIGNMENT_SYNC_ROUTINE_PROMPT }),
    });
  });

  it("asks for the syllabus of each course without grade weights", async () => {
    const { wake, tx } = scheduledSync(undefined, undefined, [], ["Calculus II", "Physics I"]);
    await wake();
    expect(tx.task.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        prompt:
          ASSIGNMENT_SYNC_ROUTINE_PROMPT +
          assignmentSyncGradeWeightsPrompt(["Calculus II", "Physics I"]),
      }),
    });
  });
});
