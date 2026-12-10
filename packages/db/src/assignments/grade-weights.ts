import type { CourseGradeWeights } from "@rakazo/contracts";
import { CourseGradeWeightsSchema } from "@rakazo/contracts";
import type { PrismaClient } from "../database/client.js";
import { readJsonColumn } from "../database/json-column.js";
import { Prisma } from "../generated/prisma/client.js";
import type { AssignmentOwner } from "./assignments.js";

/**
 * A course's grade weights, or null when none are saved. A row in a shape this release can't
 * read shows no grade rather than failing the dashboard.
 */
export function storedGradeWeights(row: {
  id: string;
  gradeWeights: unknown;
}): CourseGradeWeights | null {
  if (row.gradeWeights === null) return null;
  return readJsonColumn(
    CourseGradeWeightsSchema.nullable(),
    row.gradeWeights,
    { table: "assignment_courses", column: "gradeWeights", id: row.id },
    { fallback: null },
  );
}

/** Replaces one of the student's courses' grade weights. False when the course is not theirs. */
export async function saveCourseGradeWeights(
  db: Pick<PrismaClient, "assignmentCourse">,
  owner: AssignmentOwner,
  courseId: string,
  weights: CourseGradeWeights,
): Promise<boolean> {
  const { count } = await db.assignmentCourse.updateMany({
    where: { ...owner, id: courseId },
    data: { gradeWeights: weights },
  });
  return count > 0;
}

/** The names of the student's courses whose syllabus no sync has read for weights yet. */
export async function coursesWithoutGradeWeights(
  db: Pick<PrismaClient, "assignmentCourse">,
  owner: AssignmentOwner,
): Promise<string[]> {
  const rows = await db.assignmentCourse.findMany({
    where: { ...owner, gradeWeights: { equals: Prisma.DbNull } },
    select: { name: true },
    orderBy: { name: "asc" },
  });
  return rows.map((row) => row.name);
}
