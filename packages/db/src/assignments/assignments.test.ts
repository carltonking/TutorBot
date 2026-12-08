import type { AssignmentReading } from "@rakazo/core";
import { describe, expect, it } from "vitest";
import type { PrismaClient } from "../database/client.js";
import { saveAssignmentReadings, updateAssignmentStudentFields } from "./assignments.js";

type Row = Record<string, unknown> & { id: string };

/**
 * Just enough of the assignment tables to run the sync against: rows keyed by the same unique
 * keys the schema declares, so an upsert finds the row a second save must update.
 */
function fakeDb() {
  const courses = new Map<string, Row>();
  const assignments = new Map<string, Row>();
  let next = 1;
  const courseKey = (w: { spaceId: string; userId: string; key: string }) =>
    `${w.spaceId}|${w.userId}|${w.key}`;
  const assignmentKey = (w: {
    spaceId: string;
    userId: string;
    platform: string;
    sourceKey: string;
  }) => `${w.spaceId}|${w.userId}|${w.platform}|${w.sourceKey}`;
  const upsert = (
    table: Map<string, Row>,
    key: string,
    create: Record<string, unknown>,
    update: Record<string, unknown>,
  ) => {
    const row = table.get(key);
    const saved = row ? { ...row, ...update } : { id: `row-${next++}`, ...create };
    table.set(key, saved);
    return saved;
  };
  type CourseWhere = { spaceId_userId_key: Parameters<typeof courseKey>[0] };
  type AssignmentWhere = { spaceId_userId_platform_sourceKey: Parameters<typeof assignmentKey>[0] };
  type Write = { create: Record<string, unknown>; update: Record<string, unknown> };
  type Owned = { id: string; spaceId: string; userId: string };
  const db = {
    assignmentCourse: {
      upsert: async ({ where, create, update }: Write & { where: CourseWhere }) =>
        upsert(courses, courseKey(where.spaceId_userId_key), create, update),
    },
    assignment: {
      findUnique: async ({ where }: { where: AssignmentWhere }) =>
        assignments.get(assignmentKey(where.spaceId_userId_platform_sourceKey)) ?? null,
      upsert: async ({ where, create, update }: Write & { where: AssignmentWhere }) =>
        upsert(assignments, assignmentKey(where.spaceId_userId_platform_sourceKey), create, update),
      updateMany: async ({ where, data }: { where: Owned; data: Record<string, unknown> }) => {
        const row = [...assignments.entries()].find(
          ([, r]) => r.id === where.id && r.spaceId === where.spaceId && r.userId === where.userId,
        );
        if (!row) return { count: 0 };
        assignments.set(row[0], { ...row[1], ...data });
        return { count: 1 };
      },
      findFirst: async ({ where }: { where: Owned }) =>
        [...assignments.values()].find((r) => r.id === where.id) ?? null,
    },
  };
  return { db: db as unknown as PrismaClient, courses, assignments };
}

const owner = { spaceId: "space-1", userId: "user-1" };
const reading = (over: Partial<AssignmentReading> = {}): AssignmentReading => ({
  platform: "gradescope",
  externalId: "200",
  courseName: "MATH-UA 122 Calculus II",
  title: "Problem Set 14",
  type: "homework",
  dueAt: "2026-12-13T04:59:00.000Z",
  status: "not_started",
  url: "https://www.gradescope.com/courses/100/assignments/200",
  ...over,
});

describe("saving assignment readings", () => {
  it("is idempotent: saving the same page twice keeps one row per assignment", async () => {
    const { db, assignments, courses } = fakeDb();
    const first = await saveAssignmentReadings(db, owner, [
      reading(),
      reading({ externalId: "201", title: "Quiz 3" }),
    ]);
    const second = await saveAssignmentReadings(db, owner, [
      reading(),
      reading({ externalId: "201", title: "Quiz 3" }),
    ]);
    expect(first).toEqual({ added: 2, updated: 0 });
    expect(second).toEqual({ added: 0, updated: 2 });
    expect(assignments.size).toBe(2);
    expect(courses.size).toBe(1);
  });

  it("keys an assignment without a platform id by its deep link", async () => {
    const { db, assignments } = fakeDb();
    const linkOnly = reading({
      externalId: undefined,
      platform: "canvas",
      url: "https://school.instructure.com/courses/1/assignments/9",
    });
    await saveAssignmentReadings(db, owner, [linkOnly]);
    await saveAssignmentReadings(db, owner, [linkOnly]);
    expect([...assignments.values()].map((row) => row.sourceKey)).toEqual([
      "url:https://school.instructure.com/courses/1/assignments/9",
    ]);
  });

  it("keeps the student's minutes, priority and notes through a later sync", async () => {
    const { db, assignments } = fakeDb();
    await saveAssignmentReadings(db, owner, [reading()]);
    const id = [...assignments.values()][0]!.id;
    await updateAssignmentStudentFields(db, owner, id, {
      estimatedMinutes: 90,
      priority: "high",
      notes: "Start with problem 3",
    });
    await saveAssignmentReadings(db, owner, [
      reading({ status: "submitted", title: "Problem Set 14 (revised)" }),
    ]);
    expect([...assignments.values()][0]).toMatchObject({
      title: "Problem Set 14 (revised)",
      status: "submitted",
      estimatedMinutes: 90,
      priority: "high",
      notes: "Start with problem 3",
    });
  });

  it("never wipes an assignment a later, partial sync left out", async () => {
    const { db, assignments } = fakeDb();
    await saveAssignmentReadings(db, owner, [
      reading(),
      reading({ externalId: "201", title: "Quiz 3" }),
    ]);
    await saveAssignmentReadings(db, owner, [reading()]);
    expect(assignments.size).toBe(2);
  });

  it("does not erase a known status, due date or score when a page doesn't show them", async () => {
    const { db, assignments } = fakeDb();
    await saveAssignmentReadings(db, owner, [reading({ status: "graded", score: 9, points: 10 })]);
    await saveAssignmentReadings(db, owner, [
      reading({ status: "unknown", dueAt: undefined, score: undefined, points: undefined }),
    ]);
    expect([...assignments.values()][0]).toMatchObject({
      status: "graded",
      score: 9,
      points: 10,
      dueAt: new Date("2026-12-13T04:59:00.000Z"),
    });
  });

  it("puts one course's assignments from several platforms on one course by its code", async () => {
    const { db, courses } = fakeDb();
    await saveAssignmentReadings(db, owner, [
      reading(),
      reading({ platform: "webassign", externalId: "77", courseName: "Calculus II, MATH-UA 122" }),
    ]);
    expect(courses.size).toBe(1);
  });

  it("refuses to edit another student's assignment", async () => {
    const { db, assignments } = fakeDb();
    await saveAssignmentReadings(db, owner, [reading()]);
    const id = [...assignments.values()][0]!.id;
    const other = { spaceId: "space-1", userId: "user-2" };
    expect(await updateAssignmentStudentFields(db, other, id, { notes: "mine now" })).toBeNull();
    expect([...assignments.values()][0]!.notes).toBeUndefined();
  });
});
