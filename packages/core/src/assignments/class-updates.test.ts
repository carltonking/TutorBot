import { describe, expect, it } from "vitest";
import type { ClassAssignment, ClassNotice } from "./class-updates.js";
import {
  CLASS_UPDATE_MAX_LINES,
  classChange,
  classUpdatesDigest,
  classUpdateText,
  nextClassNotice,
  planCourseUpdate,
} from "./class-updates.js";

const ZONE = "America/New_York";
const NOW = new Date("2026-12-09T15:00:00.000Z");
const FRIDAY_NIGHT = new Date("2026-12-12T04:59:00.000Z"); // Fri, Dec 11, 11:59 PM in New York

const assignment = (fields: Partial<ClassAssignment> = {}): ClassAssignment => ({
  id: "a1",
  title: "Problem Set 5",
  url: null,
  dueAt: FRIDAY_NIGHT,
  status: "not_started",
  score: null,
  points: null,
  done: false,
  ...fields,
});
const notice = (fields: Partial<ClassNotice> = {}): ClassNotice => ({
  dueAt: FRIDAY_NIGHT,
  status: "not_started",
  score: null,
  ...fields,
});

describe("classChange", () => {
  it("reports an open assignment the student has not heard of as new", () => {
    expect(classChange(assignment(), undefined, NOW)).toBe("new");
  });

  it("keeps old finished work a newly added site lists out of the update", () => {
    const old = assignment({ dueAt: new Date("2026-10-01T04:00:00.000Z"), status: "graded" });
    expect(classChange(old, undefined, NOW)).toBeUndefined();
  });

  it("reports a due date that appears, and one that moves", () => {
    expect(classChange(assignment(), notice({ dueAt: null }), NOW)).toBe("due_added");
    const later = assignment({ dueAt: new Date("2026-12-15T04:59:00.000Z") });
    expect(classChange(later, notice(), NOW)).toBe("due_moved");
  });

  it("ignores a due date read again a few seconds off", () => {
    const reread = assignment({ dueAt: new Date(FRIDAY_NIGHT.getTime() + 30_000) });
    expect(classChange(reread, notice(), NOW)).toBeUndefined();
  });

  it("reports a posted score, then a changed one", () => {
    const graded = assignment({ status: "graded", score: 18, points: 20 });
    expect(classChange(graded, notice(), NOW)).toBe("graded");
    expect(classChange(graded, notice({ status: "graded", score: 16 }), NOW)).toBe("regraded");
  });

  it("reports work newly marked missing", () => {
    expect(classChange(assignment({ status: "missing" }), notice(), NOW)).toBe("missing");
  });

  it("says nothing when a sync saves the same assignment again", () => {
    expect(classChange(assignment({ status: "unknown" }), notice(), NOW)).toBeUndefined();
  });

  it("reports missing once while the status flaps between readings", () => {
    let told = notice();
    const reported = ["missing", "not_started", "missing", "unknown", "missing"].map((status) => {
      const current = assignment({ status });
      const change = classChange(current, told, NOW);
      told = nextClassNotice(current, told);
      return change;
    });
    expect(reported.filter(Boolean)).toEqual(["missing"]);
  });
});

describe("planCourseUpdate", () => {
  it("summarizes a course the student has heard nothing about in one line", () => {
    const items = [
      { assignment: assignment({ id: "a1", dueAt: new Date("2026-12-20T04:59:00.000Z") }) },
      { assignment: assignment({ id: "a2", title: "Quiz 3" }) },
      { assignment: assignment({ id: "a3", title: "Reading", dueAt: null }) },
    ];
    const plan = planCourseUpdate(items, NOW);
    expect(plan).toMatchObject({ kind: "first", tracked: 3, next: { id: "a2" } });
    expect(classUpdateText("Calculus II", plan!, ZONE)).toBe(
      "Now tracking 3 assignments in Calculus II. Next due: Quiz 3, Fri, Dec 11, 11:59 PM.",
    );
  });

  it("batches what changed into one message, most urgent first", () => {
    const plan = planCourseUpdate(
      [
        {
          assignment: assignment({
            id: "a1",
            title: "Midterm",
            status: "graded",
            score: 86,
            points: 100,
          }),
          notice: notice(),
        },
        {
          assignment: assignment({ id: "a2", title: "Lab 2", status: "missing" }),
          notice: notice(),
        },
        {
          assignment: assignment({
            id: "a3",
            title: "Essay [draft]",
            url: "https://lms.example.edu/a/3",
          }),
          notice: undefined,
        },
        { assignment: assignment({ id: "a4", title: "Unchanged" }), notice: notice() },
      ],
      NOW,
    );
    expect(classUpdateText("Calculus II", plan!, ZONE)).toBe(
      [
        "Updates in Calculus II:",
        "- Marked missing: Lab 2",
        "- New: [Essay \\[draft\\]](https://lms.example.edu/a/3), due Fri, Dec 11, 11:59 PM",
        "- Graded: Midterm, 86/100",
      ].join("\n"),
    );
  });

  it("has nothing to say when nothing changed", () => {
    expect(planCourseUpdate([{ assignment: assignment(), notice: notice() }], NOW)).toBeUndefined();
  });

  it("counts the changes that do not fit and points to the Dashboard", () => {
    const items = Array.from({ length: CLASS_UPDATE_MAX_LINES + 3 }, (_, index) => ({
      assignment: assignment({ id: `a${index}`, title: `Homework ${index}` }),
      notice: notice({ dueAt: null }),
    }));
    const lines = classUpdateText("Calculus II", planCourseUpdate(items, NOW)!, ZONE).split("\n");
    expect(lines).toHaveLength(CLASS_UPDATE_MAX_LINES + 1);
    expect(lines.at(-1)).toBe("- And 4 more on your Dashboard.");
  });
});

it("puts the classes no tutor manages in one Counselor message", () => {
  const first = planCourseUpdate([{ assignment: assignment() }], NOW)!;
  const changes = planCourseUpdate(
    [{ assignment: assignment({ status: "missing", title: "Lab 2" }), notice: notice() }],
    NOW,
  )!;
  expect(
    classUpdatesDigest(
      [
        { name: "Cosmology", plan: first },
        { name: "Data Science II", plan: changes },
      ],
      ZONE,
    ),
  ).toBe(
    [
      "Class updates:",
      "**Cosmology**\n- Now tracking 1 assignment. Next due: Problem Set 5, Fri, Dec 11, 11:59 PM.",
      "**Data Science II**\n- Marked missing: Lab 2",
    ].join("\n\n"),
  );
});
