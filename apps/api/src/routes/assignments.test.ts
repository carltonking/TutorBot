import type { Actor } from "@rakazo/contracts";
import type { PrismaClient } from "@rakazo/db";
import { describe, expect, it, vi } from "vitest";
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
    assignmentSync: { findUnique: vi.fn().mockResolvedValue(null) },
    run: { findFirst: vi.fn().mockResolvedValue(null) },
    bot: { findFirst: vi.fn().mockResolvedValue({ id: "counselor-1" }) },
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
});
