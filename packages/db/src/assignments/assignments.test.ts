import type { AssignmentReading } from "@rakazo/core";
import { describe, expect, it } from "vitest";
import type { PrismaClient } from "../database/client.js";
import { saveAssignmentReadings, updateAssignmentStudentFields } from "./assignments.js";

type Row = Record<string, unknown> & { id: string };
type Where = Record<string, unknown>;

/**
 * Just enough of the assignment tables to run the sync against: rows held under the same unique
 * keys the schema declares (a duplicate key fails like Postgres's unique index), and the filters
 * the save uses: equality, `in`, `startsWith`, `OR`, and a course with no assignments.
 */
function fakeDb() {
  const courses = new Map<string, Row>();
  const assignments = new Map<string, Row>();
  let next = 1;
  const uniqueFields = {
    course: ["spaceId", "userId", "key"],
    assignment: ["spaceId", "userId", "platform", "sourceKey"],
  };
  const keyOf = (fields: string[], row: Where) => fields.map((field) => row[field]).join("|");
  const matches = (row: Row, where: Where): boolean =>
    Object.entries(where).every(([field, test]) => {
      if (field === "OR") return (test as Where[]).some((part) => matches(row, part));
      if (field === "assignments")
        return ![...assignments.values()].some((a) => a.courseId === row.id);
      if (test && typeof test === "object" && "in" in test)
        return (test.in as unknown[]).includes(row[field]);
      if (test && typeof test === "object" && "not" in test) return row[field] !== test.not;
      if (test && typeof test === "object" && "startsWith" in test)
        return String(row[field]).startsWith(test.startsWith as string);
      return row[field] === test;
    });
  const table = (rows: Map<string, Row>, fields: string[], compound: string) => {
    const unique = (where: Where) => (compound in where ? (where[compound] as Where) : where);
    const find = (where: Where) => [...rows.values()].find((row) => matches(row, unique(where)));
    const write = (row: Row) => {
      const key = keyOf(fields, row);
      const holder = rows.get(key);
      if (holder && holder.id !== row.id)
        throw Object.assign(new Error("Unique constraint failed"), { code: "P2002" });
      for (const [k, r] of rows) if (r.id === row.id) rows.delete(k);
      rows.set(key, row);
      return row;
    };
    return {
      findUnique: async ({ where }: { where: Where }) => find(where) ?? null,
      findFirst: async ({ where }: { where: Where }) => find(where) ?? null,
      findMany: async ({ where }: { where: Where }) =>
        [...rows.values()].filter((row) => matches(row, where)),
      upsert: async ({ where, create, update }: { where: Where; create: Where; update: Where }) => {
        const row = find(where);
        return write(row ? { ...row, ...update } : { id: `row-${next++}`, ...create });
      },
      update: async ({ where, data }: { where: Where; data: Where }) =>
        write({ ...find(where)!, ...data }),
      updateMany: async ({ where, data }: { where: Where; data: Where }) => {
        const found = [...rows.values()].filter((row) => matches(row, where));
        for (const row of found) write({ ...row, ...data });
        return { count: found.length };
      },
      deleteMany: async ({ where }: { where: Where }) => {
        const found = [...rows.entries()].filter(([, row]) => matches(row, where));
        for (const [key] of found) rows.delete(key);
        return { count: found.length };
      },
    };
  };
  const db = {
    assignmentCourse: table(courses, uniqueFields.course, "spaceId_userId_key"),
    assignment: table(assignments, uniqueFields.assignment, "spaceId_userId_platform_sourceKey"),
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

  it("keeps the student's minutes, priority, notes and done through a later sync", async () => {
    const { db, assignments } = fakeDb();
    await saveAssignmentReadings(db, owner, [reading()]);
    const id = [...assignments.values()][0]!.id;
    await updateAssignmentStudentFields(db, owner, id, {
      estimatedMinutes: 90,
      priority: "high",
      notes: "Start with problem 3",
      done: true,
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
      done: true,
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

  it("keeps one row when an assignment closes and its id and link disappear", async () => {
    const { db, assignments } = fakeDb();
    await saveAssignmentReadings(db, owner, [reading()]);
    await saveAssignmentReadings(db, owner, [
      reading({ externalId: undefined, url: undefined, status: "missing" }),
    ]);
    expect([...assignments.values()]).toEqual([
      expect.objectContaining({ sourceKey: "id:200", status: "missing" }),
    ]);
  });

  it("keeps one row when a closed assignment shows the long form of its saved short title", async () => {
    const { db, assignments } = fakeDb();
    await saveAssignmentReadings(db, owner, [reading({ title: "PS 10" })]);
    await saveAssignmentReadings(db, owner, [
      reading({ externalId: undefined, url: undefined, title: "Problem Set 10" }),
    ]);
    expect([...assignments.values()]).toEqual([
      expect.objectContaining({ sourceKey: "id:200", title: "Problem Set 10" }),
    ]);
  });

  it("adds a row for a closed title two saved rows could both be short for", async () => {
    const { db, assignments } = fakeDb();
    await saveAssignmentReadings(db, owner, [
      reading({ title: "PS 10" }),
      reading({ externalId: "201", title: "P.S. 10" }),
    ]);
    await saveAssignmentReadings(db, owner, [
      reading({ externalId: undefined, url: undefined, title: "Problem Set 10" }),
    ]);
    expect(assignments.size).toBe(3);
  });

  it("gives a row saved before its id was known that id, instead of adding a second row", async () => {
    const { db, assignments } = fakeDb();
    await saveAssignmentReadings(db, owner, [reading({ externalId: undefined, url: undefined })]);
    await saveAssignmentReadings(db, owner, [reading()]);
    expect([...assignments.values()].map((row) => row.sourceKey)).toEqual(["id:200"]);
  });

  it("matches an item from a shared page whether it was saved alone or with the others", async () => {
    const { db, assignments } = fakeDb();
    const announcement = (title: string, linkShared?: boolean) =>
      reading({
        platform: "brightspace",
        externalId: undefined,
        courseName: "Sample Seminar",
        title,
        url: "https://school.example.edu/d2l/le/news/1/2/view",
        linkShared,
      });
    await saveAssignmentReadings(db, owner, [announcement("Essay 1")]);
    await saveAssignmentReadings(db, owner, [
      announcement("Essay 1", true),
      announcement("Essay 2", true),
    ]);
    await saveAssignmentReadings(db, owner, [announcement("Essay 2")]);
    expect([...assignments.values()].map((row) => row.title).sort()).toEqual([
      "Essay 1",
      "Essay 2",
    ]);
  });

  it("merges a course saved by its name into the same course once its code is shown", async () => {
    const { db, assignments, courses } = fakeDb();
    const homework = (over: Partial<AssignmentReading>) =>
      reading({ platform: "brightspace", externalId: undefined, url: undefined, ...over });
    await saveAssignmentReadings(db, owner, [homework({ courseName: "Sample Programming" })]);
    await saveAssignmentReadings(db, owner, [
      homework({ courseName: "Sample Programming", courseCode: "CSCI-UA 101" }),
    ]);
    await saveAssignmentReadings(db, owner, [homework({ courseName: "Sample Programming" })]);
    expect([...courses.values()]).toEqual([
      expect.objectContaining({ key: "code:CSCI-UA 101", name: "Sample Programming" }),
    ]);
    expect(assignments.size).toBe(1);
  });

  it("merges a course saved twice, by name and by code, into the code's", async () => {
    const { db, assignments, courses } = fakeDb();
    await saveAssignmentReadings(db, owner, [
      reading({ courseName: "Sample Programming", externalId: "1", title: "Lab 1" }),
      reading({ courseName: "CSCI-UA 101", externalId: "2", title: "Lab 2" }),
    ]);
    await saveAssignmentReadings(db, owner, [
      reading({ courseName: "Sample Programming", courseCode: "CSCI-UA 101", externalId: "1" }),
    ]);
    const [course] = [...courses.values()];
    expect(courses.size).toBe(1);
    expect([...assignments.values()].every((row) => row.courseId === course?.id)).toBe(true);
  });

  it("moves a homework platform's rows saved as another site onto the platform", async () => {
    const { db, assignments } = fakeDb();
    const link = "https://www.gradescope.com/courses/100/assignments/200";
    await saveAssignmentReadings(db, owner, [
      reading({ platform: "other", externalId: undefined, url: link }),
    ]);
    await saveAssignmentReadings(db, owner, [reading()]);
    expect([...assignments.values()]).toEqual([
      expect.objectContaining({ platform: "gradescope", sourceKey: "id:200" }),
    ]);
  });

  it("finds a course saved with its code for a page that shows only its name", async () => {
    const { db, courses } = fakeDb();
    const lab = (courseName: string, courseCode?: string) =>
      reading({
        platform: "brightspace",
        externalId: undefined,
        url: undefined,
        courseName,
        courseCode,
      });
    await saveAssignmentReadings(db, owner, [
      lab("CSCI-UA 101 Intro to Computer Science", "CSCI-UA 101"),
    ]);
    await saveAssignmentReadings(db, owner, [lab("Intro to Computer Science")]);
    expect(courses.size).toBe(1);
  });

  it("keeps one row for Cengage work read once on its MindTap path and once on Cengage", async () => {
    const { db, assignments } = fakeDb();
    const homework = (platform: "mindtap" | "cengage") =>
      reading({ platform, externalId: undefined, url: undefined, title: "Chapter 5 Homework" });
    await saveAssignmentReadings(db, owner, [homework("mindtap")]);
    await saveAssignmentReadings(db, owner, [homework("cengage")]);
    expect(assignments.size).toBe(1);
  });

  it("keeps two closed assignments with the same title apart, save after save", async () => {
    const { db, assignments } = fakeDb();
    const quiz = reading({
      externalId: undefined,
      url: undefined,
      title: "Quiz",
      status: "graded",
    });
    await saveAssignmentReadings(db, owner, [quiz, quiz]);
    await saveAssignmentReadings(db, owner, [quiz, quiz]);
    expect(assignments.size).toBe(2);
  });

  it("drops a session id saved in a link on the next save", async () => {
    const { db, assignments } = fakeDb();
    await saveAssignmentReadings(db, owner, [reading()]);
    const [row] = [...assignments.values()];
    row!.url = "https://www.gradescope.com/courses/100;jsessionid=ABC?verifier=v";
    await saveAssignmentReadings(db, owner, [reading({ externalId: "201", title: "Other" })]);
    expect(assignments.get(`${owner.spaceId}|${owner.userId}|gradescope|id:200`)?.url).toBe(
      "https://www.gradescope.com/courses/100",
    );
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
