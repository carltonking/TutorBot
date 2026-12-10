import type { CourseGradeWeights } from "@rakazo/contracts";
import {
  GRADE_CATEGORIES_MAX,
  GRADE_SCALE_MAX,
  GradeCategorySchema,
  GradeScaleStepSchema,
} from "@rakazo/contracts";
import { courseCodeIn, gradeCategoryTotals, withoutLinkSecrets } from "@rakazo/core";
import { saveCourseGradeWeights, savedCourse } from "@rakazo/db";
import { z } from "zod";
import type { AssignmentSyncRun, AssignmentToolDeps } from "./assignment-tools.js";

/** How far the percents may add up from 100: a syllabus's rounded thirds add up to 99.9. */
const PERCENT_SUM_SLACK = 1;

const { titleWords, ...categoryFields } = GradeCategorySchema.shape;

/** save_grade_weights's input as the bot sends it. */
const InputSchema = z.object({
  course: z.string().trim().min(1).max(200),
  course_code: z.string().trim().min(1).max(40).optional(),
  source_title: z.string().trim().min(1).max(300),
  source_url: z.string().trim().min(1).max(2048).optional(),
  categories: z
    .array(z.object({ ...categoryFields, title_words: titleWords }))
    .max(GRADE_CATEGORIES_MAX),
  scale: z.array(GradeScaleStepSchema).max(GRADE_SCALE_MAX).optional(),
});

/** Why the weights can't be saved as sent, or undefined when they can. */
function weightsProblem(input: z.infer<typeof InputSchema>): string | undefined {
  const { categories } = input;
  const labels = new Set(categories.map((category) => category.label.toLowerCase()));
  if (labels.size < categories.length) return "Give each category its own label.";
  const sum = categories.reduce((total, category) => total + category.percent, 0);
  if (categories.length && Math.abs(sum - 100) > PERCENT_SUM_SLACK)
    return `The percents add up to ${Number(sum.toFixed(2))}, not 100. Check the syllabus's weights, and leave out anything not part of the grade, such as extra credit.`;
  return undefined;
}

/**
 * save_grade_weights: a course's grade weights read from its syllabus, saved for the dashboard's
 * current grade. Only a course already on the student's dashboard. The answer says how many of
 * the course's assignments each category takes, so the bot can fix rules that take none or leave
 * graded work out.
 */
export async function saveGradeWeights(
  deps: AssignmentToolDeps,
  run: AssignmentSyncRun,
  args: unknown,
  now = new Date(),
) {
  const parsed = InputSchema.safeParse(args);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    return { error: `${issue?.path.join(".") || "input"}: ${issue?.message ?? "invalid"}` };
  }
  const input = parsed.data;
  const problem = weightsProblem(input);
  if (problem) return { error: problem };
  const courseId = await savedCourse(deps.prisma, run.owner, {
    courseName: input.course,
    courseCode: input.course_code ?? courseCodeIn(input.course),
  });
  if (!courseId) {
    const courses = await deps.prisma.assignmentCourse.findMany({
      where: run.owner,
      select: { name: true },
      orderBy: { name: "asc" },
    });
    return {
      error: `"${input.course}" isn't on the learner's dashboard. Use one of its courses: ${courses.map((course) => course.name).join("; ") || "none yet"}.`,
    };
  }
  const weights: CourseGradeWeights = {
    source: {
      title: input.source_title,
      ...(input.source_url ? { url: withoutLinkSecrets(input.source_url) } : {}),
    },
    categories: input.categories.map(({ title_words, ...category }) => ({
      ...category,
      ...(title_words ? { titleWords: title_words } : {}),
    })),
    ...(input.scale?.length ? { scale: input.scale } : {}),
    savedAt: now.toISOString(),
  };
  await saveCourseGradeWeights(deps.prisma, run.owner, courseId, weights);
  await deps.changed();
  const work = await deps.prisma.assignment.findMany({
    where: { ...run.owner, courseId },
    select: { platform: true, type: true, title: true, status: true, score: true, points: true },
  });
  const totals = gradeCategoryTotals(weights.categories, work);
  return {
    ok: true,
    categories: totals.categories.map(({ label, items, graded }) => ({
      label,
      assignments: items,
      graded,
    })),
    ...(totals.unmatchedGraded
      ? {
          not_counted: `${totals.unmatchedGraded} graded assignments match no category and count toward no grade. If they belong in one, fix its rules and save again.`,
        }
      : {}),
  };
}
