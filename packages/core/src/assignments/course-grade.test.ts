import type { CourseGradeWeights, GradeCategory } from "@rakazo/contracts";
import { describe, expect, it } from "vitest";
import type { GradedWork } from "./course-grade.js";
import {
  courseGrade,
  gradeCategoryIndex,
  gradeCategoryTotals,
  gradeLetter,
} from "./course-grade.js";

function work(fields: Partial<GradedWork>): GradedWork {
  return {
    platform: "gradescope",
    type: "homework",
    title: "Problem Set 1",
    status: "graded",
    score: null,
    points: null,
    ...fields,
  };
}

function weights(categories: GradeCategory[], scale?: CourseGradeWeights["scale"]) {
  return {
    source: { title: "Syllabus" },
    categories,
    ...(scale ? { scale } : {}),
    savedAt: "2026-12-01T00:00:00.000Z",
  } satisfies CourseGradeWeights;
}

// Two kinds of homework on different platforms carry different weights.
const SYLLABUS: GradeCategory[] = [
  { label: "Online homework", percent: 10, platforms: ["webassign"], types: ["homework"] },
  { label: "Written homework", percent: 15, platforms: ["gradescope"], types: ["homework"] },
  { label: "Quizzes", percent: 15, types: ["quiz"] },
  { label: "Final exam", percent: 30, titleWords: ["final exam"] },
  { label: "Midterms", percent: 30, types: ["exam"] },
];

describe("which category an assignment counts in", () => {
  it("needs every rule a category gives, so homework splits by platform", () => {
    const online = work({ platform: "webassign", title: "Section 3.1" });
    expect(gradeCategoryIndex(SYLLABUS, online)).toBe(0);
    expect(gradeCategoryIndex(SYLLABUS, work({}))).toBe(1);
    expect(gradeCategoryIndex(SYLLABUS, work({ platform: "canvas" }))).toBe(-1);
  });

  it("puts work in the first category it matches", () => {
    expect(gradeCategoryIndex(SYLLABUS, work({ type: "exam", title: "Final Exam" }))).toBe(3);
    expect(gradeCategoryIndex(SYLLABUS, work({ type: "exam", title: "Midterm 2" }))).toBe(4);
  });

  it("matches title words at the start of words, ignoring case and accents", () => {
    const categories: GradeCategory[] = [
      { label: "Labs", percent: 100, titleWords: ["lab", "exposé"] },
    ];
    expect(gradeCategoryIndex(categories, work({ title: "LABS: week 2" }))).toBe(0);
    expect(gradeCategoryIndex(categories, work({ title: "Expose 1" }))).toBe(0);
    expect(gradeCategoryIndex(categories, work({ title: "Collaboration" }))).toBe(-1);
  });

  it("takes no work into a category with no rules", () => {
    expect(gradeCategoryIndex([{ label: "Participation", percent: 10 }], work({}))).toBe(-1);
  });
});

describe("a course's current grade", () => {
  it("averages each category's points earned over points possible, by weight", () => {
    const grade = courseGrade(weights(SYLLABUS), [
      work({ platform: "webassign", score: 18, points: 20 }),
      work({ platform: "webassign", score: 10, points: 10 }),
      work({ score: 8, points: 10 }),
      work({ type: "quiz", score: 4, points: 5 }),
      work({ type: "exam", title: "Midterm 1", score: 45, points: 50 }),
    ]);
    // Online 28/30, written 0.8, quizzes 0.8, midterms 0.9, over the 70% graded so far.
    const expected = ((10 * 28) / 30 + 15 * 0.8 + 15 * 0.8 + 30 * 0.9) / 70;
    expect(grade?.percent).toBeCloseTo(expected * 100, 10);
    expect(grade?.gradedWeight).toBeCloseTo(70, 10);
    expect(grade?.letter).toBeNull();
  });

  it("leaves out work without a score or points, excused work and work no category takes", () => {
    const grade = courseGrade(weights(SYLLABUS), [
      work({ score: 9, points: 10 }),
      work({ score: null, points: 10, status: "submitted" }),
      work({ score: 5, points: 0 }),
      work({ score: 0, points: 10, status: "excused" }),
      work({ platform: "canvas", score: 0, points: 10 }),
    ]);
    expect(grade?.percent).toBeCloseTo(90, 10);
    expect(grade?.gradedWeight).toBeCloseTo(15, 10);
  });

  it("counts graded work no category takes, so the student can be told", () => {
    const totals = gradeCategoryTotals(SYLLABUS, [
      work({ platform: "canvas", score: 1, points: 2 }),
      work({ platform: "canvas" }),
      work({ score: 1, points: 2 }),
      work({}),
    ]);
    expect(totals.unmatchedGraded).toBe(1);
    expect(totals.categories[1]).toMatchObject({ items: 2, graded: 1, score: 1, points: 2 });
  });

  it("measures graded weight against the syllabus's total when it is not exactly 100", () => {
    const thirds = ["A", "B", "C"].map((label) => ({ label, percent: 33.3, titleWords: [label] }));
    const grade = courseGrade(weights(thirds), [work({ title: "A 1", score: 1, points: 1 })]);
    expect(grade?.gradedWeight).toBeCloseTo(100 / 3, 10);
  });

  it("gives no grade without weights, or before any category has graded work", () => {
    expect(courseGrade(null, [work({ score: 9, points: 10 })])).toBeNull();
    expect(courseGrade(weights([]), [work({ score: 9, points: 10 })])).toBeNull();
    expect(courseGrade(weights(SYLLABUS), [work({ status: "not_started" })])).toBeNull();
  });

  it("gives the syllabus's letter for the grade", () => {
    const scale = [
      { letter: "A", min: 93 },
      { letter: "A-", min: 90 },
      { letter: "B+", min: 87 },
    ];
    const grade = courseGrade(weights(SYLLABUS, scale), [work({ score: 91, points: 100 })]);
    expect(grade?.letter).toBe("A-");
  });
});

describe("the letter for a percent", () => {
  const scale = [
    { letter: "B", min: 80 },
    { letter: "A", min: 90 },
  ];

  it("reads the percent as shown, so 89.96% shows as 90.0% and an A", () => {
    expect(gradeLetter(scale, 89.96)).toBe("A");
    expect(gradeLetter(scale, 89.94)).toBe("B");
  });

  it("has no letter below the scale", () => {
    expect(gradeLetter(scale, 70)).toBeNull();
  });
});
