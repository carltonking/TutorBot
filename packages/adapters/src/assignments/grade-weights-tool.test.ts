import { describe, expect, it, vi } from "vitest";
import type { AssignmentToolDeps } from "./assignment-tools.js";
import { saveGradeWeights } from "./grade-weights-tool.js";

const run = { owner: { spaceId: "space-1", userId: "student-1" }, runId: "run-1" };
const NOW = new Date("2026-12-08T15:00:00.000Z");

/** One course on the student's dashboard, with a graded homework and an ungraded quiz. */
function fakeDeps() {
  const prisma = {
    assignmentCourse: {
      findMany: vi
        .fn()
        .mockResolvedValue([{ id: "course-1", key: "code:MATH 122", name: "MATH 122 Calculus" }]),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
    assignment: {
      findMany: vi.fn().mockResolvedValue([
        {
          platform: "webassign",
          type: "homework",
          title: "Section 2.1",
          status: "graded",
          score: 9,
          points: 10,
        },
        {
          platform: "gradescope",
          type: "quiz",
          title: "Quiz 1",
          status: "not_started",
          score: null,
          points: 5,
        },
        {
          platform: "gradescope",
          type: "other",
          title: "Bonus",
          status: "graded",
          score: 2,
          points: 2,
        },
      ]),
    },
  };
  const changed = vi.fn().mockResolvedValue(undefined);
  return { prisma, changed, deps: { prisma, changed } as unknown as AssignmentToolDeps };
}

const input = {
  course: "MATH 122 Calculus",
  source_title: "Course syllabus",
  source_url: "https://school.example/syllabus?token=secret-value",
  categories: [
    { label: "Homework", percent: 40, platforms: ["webassign"], types: ["homework"] },
    { label: "Quizzes", percent: 60, title_words: ["quiz"] },
  ],
};

describe("save_grade_weights", () => {
  it("saves the course's weights with their source, and says what each category takes", async () => {
    const { deps, prisma, changed } = fakeDeps();
    const result = await saveGradeWeights(deps, run, input, NOW);
    expect(prisma.assignmentCourse.updateMany).toHaveBeenCalledWith({
      where: { ...run.owner, id: "course-1" },
      data: {
        gradeWeights: {
          source: { title: "Course syllabus", url: "https://school.example/syllabus" },
          categories: [
            { label: "Homework", percent: 40, platforms: ["webassign"], types: ["homework"] },
            { label: "Quizzes", percent: 60, titleWords: ["quiz"] },
          ],
          savedAt: NOW.toISOString(),
        },
      },
    });
    expect(changed).toHaveBeenCalled();
    expect(result).toMatchObject({
      ok: true,
      categories: [
        { label: "Homework", assignments: 1, graded: 1 },
        { label: "Quizzes", assignments: 1, graded: 0 },
      ],
    });
    expect(result).toHaveProperty("not_counted", expect.stringContaining("1 graded assignments"));
  });

  it("refuses percents that do not add up to about 100", async () => {
    const { deps, prisma } = fakeDeps();
    const categories = [{ ...input.categories[0]!, percent: 50 }, input.categories[1]!];
    const result = await saveGradeWeights(deps, run, { ...input, categories });
    expect(result).toEqual({ error: expect.stringContaining("add up to 110, not 100") });
    expect(prisma.assignmentCourse.updateMany).not.toHaveBeenCalled();
  });

  it("takes rounded thirds that add up to 99.9", async () => {
    const { deps } = fakeDeps();
    const categories = ["Exam 1", "Exam 2", "Exam 3"].map((label) => ({
      label,
      percent: 33.3,
      title_words: [label],
    }));
    expect(await saveGradeWeights(deps, run, { ...input, categories })).toMatchObject({ ok: true });
  });

  it("refuses two categories with one label", async () => {
    const { deps } = fakeDeps();
    const categories = [input.categories[0]!, { ...input.categories[1]!, label: "homework" }];
    expect(await saveGradeWeights(deps, run, { ...input, categories })).toEqual({
      error: "Give each category its own label.",
    });
  });

  it("refuses a course not on the dashboard, naming the ones that are", async () => {
    const { deps, prisma } = fakeDeps();
    const result = await saveGradeWeights(deps, run, { ...input, course: "Art History" });
    expect(result).toEqual({
      error: expect.stringContaining("Use one of its courses: MATH 122 Calculus."),
    });
    expect(prisma.assignmentCourse.updateMany).not.toHaveBeenCalled();
  });

  it("saves a syllabus without weights as no categories, so it is not read again", async () => {
    const { deps, prisma } = fakeDeps();
    expect(await saveGradeWeights(deps, run, { ...input, categories: [] })).toMatchObject({
      ok: true,
      categories: [],
    });
    expect(prisma.assignmentCourse.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: { gradeWeights: expect.objectContaining({ categories: [] }) },
      }),
    );
  });
});
