import type { AssignmentReading } from "@rakazo/core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PrismaClient } from "../database/client.js";
import { createDb } from "../database/client.js";
import { asSystem } from "../database/row-security.js";
import { finishAssignmentSyncCoverage, recordAssignmentSiteRead } from "./assignment-sync-sites.js";
import {
  claimAssignmentSync,
  getAssignmentSync,
  saveAssignmentReadings,
  startAssignmentSync,
  updateAssignmentStudentFields,
} from "./assignments.js";
import {
  coursesWithoutGradeWeights,
  saveCourseGradeWeights,
  storedGradeWeights,
} from "./grade-weights.js";

const databaseUrl = process.env.DATABASE_URL;
const describePostgres = process.env.VERIFY_DATABASE && databaseUrl ? describe : describe.skip;

describePostgres("assignments (PostgreSQL)", () => {
  const suffix = `${process.pid}-${Date.now()}`;
  const organizationId = `assignments-org-${suffix}`;
  const spaceId = `assignments-space-${suffix}`;
  let prisma: PrismaClient;
  let close: () => Promise<void>;
  let student = 0;
  /** A fresh student in the test Space, so each case starts with an empty dashboard. */
  const owner = () => ({ spaceId, userId: `assignments-user-${suffix}-${++student}` });

  beforeAll(async () => {
    const db = createDb(databaseUrl!);
    prisma = asSystem(db.prisma);
    close = async () => {
      // Deleting the organization removes its Space, and the Space's assignments with it.
      await prisma.organization.deleteMany({ where: { id: organizationId } });
      await db.prisma.$disconnect();
      await db.pool.end();
    };
    await prisma.organization.create({
      data: { id: organizationId, name: "School", slug: organizationId, createdAt: new Date() },
    });
    await prisma.space.create({ data: { id: spaceId, organizationId, name: "Classes" } });
  });

  afterAll(async () => close?.());

  const readings = (count: number): AssignmentReading[] =>
    Array.from({ length: count }, (_, index) => ({
      platform: "gradescope",
      externalId: `hw-${index}`,
      courseName: index % 2 ? "CS 101 Intro to Programming" : "MATH 122 Calculus",
      title: `Homework ${index}`,
      dueAt: "2026-12-10T04:59:00.000Z",
      status: "not_started",
    }));

  it("saves each assignment once when several syncs of the same page run at the same time", async () => {
    const student = owner();
    const results = await Promise.allSettled(
      Array.from({ length: 6 }, () => saveAssignmentReadings(prisma, student, readings(10))),
    );
    // Every sync finishes: one losing a race to insert the same row must not fail the whole save.
    expect(results.filter((result) => result.status === "rejected")).toEqual([]);
    expect(await prisma.assignment.count({ where: student })).toBe(10);
    expect(await prisma.assignmentCourse.count({ where: student })).toBe(2);
  });

  it("keeps the student's minutes, priority, notes and done when a sync reads the assignment again", async () => {
    const student = owner();
    await saveAssignmentReadings(prisma, student, readings(1));
    const row = await prisma.assignment.findFirstOrThrow({ where: student });
    await updateAssignmentStudentFields(prisma, student, row.id, {
      estimatedMinutes: 90,
      priority: "high",
      notes: "Ask about question 3",
      done: true,
    });
    await saveAssignmentReadings(prisma, student, [{ ...readings(1)[0]!, status: "submitted" }]);
    expect(await prisma.assignment.findUniqueOrThrow({ where: { id: row.id } })).toMatchObject({
      status: "submitted",
      estimatedMinutes: 90,
      priority: "high",
      notes: "Ask about question 3",
      done: true,
    });
  });

  it("never deletes assignments a later, partial sync leaves out", async () => {
    const student = owner();
    await saveAssignmentReadings(prisma, student, readings(5));
    await saveAssignmentReadings(prisma, student, readings(2));
    await saveAssignmentReadings(prisma, student, []);
    expect(await prisma.assignment.count({ where: student })).toBe(5);
  });

  it("starts one sync when Sync now is pressed several times at once", async () => {
    const student = owner();
    const isRunning = async (tx: Pick<PrismaClient, "assignmentSync">) =>
      (await getAssignmentSync(tx, student))?.state === "running";
    const started = await Promise.all(
      Array.from({ length: 5 }, () => claimAssignmentSync(prisma, student, isRunning)),
    );
    expect(started.filter(Boolean)).toHaveLength(1);
    expect(await getAssignmentSync(prisma, student)).toMatchObject({
      state: "running",
      runId: null,
    });
  });

  it("ends a sync partial when a read site has a recent course it did not reach, naming it", async () => {
    const student = owner();
    // Last week's sync saw both courses; this one reads only Calculus.
    const lastWeek = new Date(Date.now() - 7 * 24 * 60 * 60_000);
    await saveAssignmentReadings(prisma, student, readings(2), lastWeek);
    await startAssignmentSync(prisma, student, null, new Date(Date.now() - 60_000));
    await saveAssignmentReadings(prisma, student, readings(1));
    await recordAssignmentSiteRead(prisma, student, {
      host: "gradescope.com",
      platform: "gradescope",
    });
    const ended = await finishAssignmentSyncCoverage(prisma, student, {
      expected: [{ host: "gradescope.com", platform: "gradescope" }],
      outcome: "done",
      reason: null,
    });
    expect(ended.state).toBe("partial");
    expect((await getAssignmentSync(prisma, student))?.sites).toEqual([
      {
        host: "gradescope.com",
        platform: "gradescope",
        lastSyncedAt: expect.any(String),
        missed: [{ name: "CS 101 Intro to Programming", lastSyncedAt: lastWeek.toISOString() }],
      },
    ]);
  });

  it("keeps a course's grade weights and asks only for the courses still without them", async () => {
    const student = owner();
    await saveAssignmentReadings(prisma, student, readings(2));
    const [calculus] = await prisma.assignmentCourse.findMany({
      where: { ...student, name: "MATH 122 Calculus" },
    });
    const weights = {
      source: { title: "Syllabus", url: "https://school.example/syllabus" },
      categories: [{ label: "Homework", percent: 100, types: ["homework" as const] }],
      savedAt: "2026-12-01T00:00:00.000Z",
    };
    expect(await saveCourseGradeWeights(prisma, owner(), calculus!.id, weights)).toBe(false);
    expect(await coursesWithoutGradeWeights(prisma, student)).toHaveLength(2);
    expect(await saveCourseGradeWeights(prisma, student, calculus!.id, weights)).toBe(true);

    expect(await coursesWithoutGradeWeights(prisma, student)).toEqual([
      "CS 101 Intro to Programming",
    ]);
    const row = await prisma.assignmentCourse.findUniqueOrThrow({ where: { id: calculus!.id } });
    expect(storedGradeWeights(row)).toEqual(weights);
  });
});
