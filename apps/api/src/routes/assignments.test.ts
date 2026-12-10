import type { Actor } from "@rakazo/contracts";
import { ASSIGNMENT_SYNC_ROUTINE_CRON, ASSIGNMENT_SYNC_ROUTINE_PROMPT } from "@rakazo/core";
import type { PrismaClient } from "@rakazo/db";
import { describe, expect, it, vi } from "vitest";
import { refreshSyncRoutine } from "../assignments/assignment-sync-now.js";
import type { RouterDeps } from "../router.js";
import { appHandler, handle } from "../router-test-support.js";

const actor = {
  spaceId: "space-1",
  userId: "student-1",
  email: "student@example.test",
  isDeploymentOwner: false,
} satisfies Actor;

const now = new Date("2026-12-08T15:00:00.000Z");
const row = {
  id: "a-1",
  spaceId: actor.spaceId,
  userId: actor.userId,
  courseId: "c-1",
  platform: "gradescope",
  sourceKey: "id:200",
  externalId: "200",
  title: "Problem Set 14",
  type: "homework",
  dueAt: new Date("2026-12-13T04:59:00.000Z"),
  status: "graded",
  score: 9,
  points: 10,
  url: "https://www.gradescope.com/courses/1/assignments/200",
  firstSeenAt: now,
  lastSeenAt: now,
  lastSyncedAt: now,
  estimatedMinutes: null,
  priority: "auto",
  notes: "",
  done: false,
  createdAt: now,
  updatedAt: now,
};

/** Just the tables the dashboard reads, answering for one student's one assignment. */
function fakePrisma() {
  return {
    assignment: {
      findMany: vi.fn().mockResolvedValue([row]),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      findFirst: vi.fn().mockResolvedValue({ ...row, notes: "Start early" }),
    },
    assignmentCourse: {
      findMany: vi
        .fn()
        .mockResolvedValue([
          { id: "c-1", name: "Calculus II", code: "MATH-UA 122", term: "Fall 2026" },
        ]),
    },
    assignmentSync: {
      findUnique: vi.fn().mockResolvedValue(null),
      upsert: vi.fn().mockResolvedValue({}),
    },
    routine: { findFirst: vi.fn().mockResolvedValue(null) },
    $executeRaw: vi.fn().mockResolvedValue(1),
    $transaction: vi.fn(),
    run: { findFirst: vi.fn().mockResolvedValue(null) },
    bot: {
      findFirst: vi.fn().mockResolvedValue({ id: "counselor-1" }),
      findMany: vi.fn().mockResolvedValue([]),
    },
    vaultCredential: { findMany: vi.fn().mockResolvedValue([]) },
    spaceSettingOverride: { findUnique: vi.fn().mockResolvedValue(null) },
  };
}

async function rpc(
  prisma: ReturnType<typeof fakePrisma>,
  path: string,
  input: unknown,
  caller: Actor | null = actor,
) {
  const response = await handle(
    appHandler({
      prisma: prisma as unknown as PrismaClient,
      env: {},
      dataDir: "/tmp",
    } as RouterDeps),
    new Request(`http://127.0.0.1/rpc/assignments/${path}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ json: input }),
    }),
    { prefix: "/rpc", context: { actor: caller } },
  );
  return { status: response.status, json: (await response.json()).json };
}

describe("assignments routes", () => {
  it("refuses a caller who is not signed in, before reading anything", async () => {
    const prisma = fakePrisma();
    const { status } = await rpc(prisma, "list", undefined, null);
    expect(status).toBe(401);
    expect(prisma.assignment.findMany).not.toHaveBeenCalled();
  });

  it("lists only the caller's own assignments in their Space, done when graded", async () => {
    const prisma = fakePrisma();
    const { status, json } = await rpc(prisma, "list", undefined);
    expect(status).toBe(200);
    expect(prisma.assignment.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { spaceId: "space-1", userId: "student-1" } }),
    );
    expect(json.assignments[0]).toMatchObject({ platformName: "Gradescope", completed: true });
    expect(json.courses[0].platforms).toEqual([{ id: "gradescope", name: "Gradescope" }]);
    expect(json.sync).toMatchObject({ state: "never", counselorBotId: "counselor-1" });
  });

  it("gives each course its current grade from the weights its syllabus gives", async () => {
    const prisma = fakePrisma();
    prisma.assignmentCourse.findMany.mockResolvedValue([
      {
        id: "c-1",
        name: "Calculus II",
        code: "MATH-UA 122",
        term: "Fall 2026",
        gradeWeights: {
          source: { title: "Syllabus" },
          categories: [
            { label: "Homework", percent: 40, types: ["homework"] },
            { label: "Exams", percent: 60, types: ["exam"] },
          ],
          savedAt: now.toISOString(),
        },
      },
    ]);
    const { json } = await rpc(prisma, "list", undefined);
    expect(json.courses[0].grade).toEqual({ percent: 90, gradedWeight: 40, letter: null });
  });

  it("saves only the student's own fields, on their own assignment", async () => {
    const prisma = fakePrisma();
    const { status } = await rpc(prisma, "update", {
      assignmentId: "a-1",
      notes: "Start early",
      priority: "high",
      estimatedMinutes: 45,
      status: "not_started",
      title: "Renamed",
    });
    expect(status).toBe(200);
    expect(prisma.assignment.updateMany).toHaveBeenCalledWith({
      where: { id: "a-1", spaceId: "space-1", userId: "student-1" },
      data: { notes: "Start early", priority: "high", estimatedMinutes: 45 },
    });
  });

  it("saves done as one of the student's own fields", async () => {
    const prisma = fakePrisma();
    const { status } = await rpc(prisma, "update", { assignmentId: "a-1", done: true });
    expect(status).toBe(200);
    expect(prisma.assignment.updateMany).toHaveBeenCalledWith({
      where: { id: "a-1", spaceId: "space-1", userId: "student-1" },
      data: { done: true },
    });
  });

  it("answers not found for another student's assignment", async () => {
    const prisma = fakePrisma();
    prisma.assignment.updateMany.mockResolvedValue({ count: 0 });
    const { status } = await rpc(prisma, "update", { assignmentId: "a-9", notes: "mine" });
    expect(status).toBe(404);
  });

  it("refuses Sync now without a school site, before starting a run", async () => {
    const prisma = fakePrisma();
    const { status, json } = await rpc(prisma, "syncNow", {});
    expect(status).toBe(400);
    expect(json.message).toContain("school site");
  });

  it("starts no sync on opening the dashboard when one started under half an hour ago", async () => {
    const prisma = fakePrisma();
    prisma.$transaction.mockImplementation((work: (tx: unknown) => unknown) => work(prisma));
    // A login the Counselor saved in chat, with no school site marked.
    prisma.vaultCredential.findMany.mockResolvedValue([{ auth: { type: "login" } }]);
    prisma.assignmentSync.findUnique.mockResolvedValue({
      state: "done",
      reason: null,
      runId: "run-1",
      startedAt: new Date(Date.now() - 10 * 60_000),
      lastSyncedAt: null,
    });
    const { status, json } = await rpc(prisma, "syncNow", { whenDue: true });
    expect(status).toBe(200);
    expect(json).toMatchObject({ state: "done", hasSchoolSites: true });
    // Decided under the student's sync lock, and nothing was marked running.
    expect(prisma.$executeRaw).toHaveBeenCalled();
    expect(prisma.assignmentSync.upsert).not.toHaveBeenCalled();
  });

  it("answers Sync now with the scheduled sync still queued, starting no second run", async () => {
    const prisma = fakePrisma();
    prisma.$transaction.mockImplementation((work: (tx: unknown) => unknown) => work(prisma));
    prisma.vaultCredential.findMany.mockResolvedValue([{ auth: { type: "login" } }]);
    // The schedule marked the sync running with its run when it queued it.
    prisma.assignmentSync.findUnique.mockResolvedValue({
      id: "sync-1",
      state: "running",
      reason: null,
      runId: "run-scheduled",
      startedAt: new Date(),
      lastSyncedAt: null,
      sites: null,
    });
    prisma.run.findFirst.mockResolvedValue({ status: "queued" });
    const { status, json } = await rpc(prisma, "syncNow", {});
    expect(status).toBe(200);
    expect(json).toMatchObject({ state: "running" });
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    expect(prisma.assignmentSync.upsert).not.toHaveBeenCalled();
  });
});

describe("refreshSyncRoutine", () => {
  const routine = {
    id: "routine-1",
    prompt: "An older sync prompt",
    crons: ["0 */4 * * *"],
    timezone: "America/New_York",
    active: true,
    endsAt: null,
  };

  it("brings a routine created by an earlier release to the current prompt and schedule", async () => {
    const update = vi.fn().mockResolvedValue({});
    const refreshed = await refreshSyncRoutine({ routine: { update } } as never, routine);
    expect(refreshed).toMatchObject({
      prompt: ASSIGNMENT_SYNC_ROUTINE_PROMPT,
      crons: [ASSIGNMENT_SYNC_ROUTINE_CRON],
    });
    expect(update).toHaveBeenCalledWith({
      where: { id: "routine-1" },
      data: expect.objectContaining({ nextRunAt: expect.any(Date) }),
    });
  });

  it("keeps a schedule the student chose", async () => {
    const update = vi.fn().mockResolvedValue({});
    const crons = ["0 8 * * *"];
    await refreshSyncRoutine({ routine: { update } } as never, { ...routine, crons });
    expect(update).toHaveBeenCalledWith({
      where: { id: "routine-1" },
      data: { prompt: ASSIGNMENT_SYNC_ROUTINE_PROMPT },
    });
  });
});
