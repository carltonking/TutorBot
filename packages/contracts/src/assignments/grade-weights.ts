import { z } from "zod";
import { IsoDate } from "../ids.js";
import { AssignmentPlatformId, AssignmentType } from "./assignments.js";

export const GRADE_CATEGORIES_MAX = 20;
export const GRADE_TITLE_WORDS_MAX = 20;
export const GRADE_SCALE_MAX = 20;

/**
 * One part of a course's grade as its syllabus weighs it, and the rules that say which
 * assignments count in it. An assignment matches when it matches every rule given, and a rule
 * when it matches any of its values. A category with no rules matches nothing: no site posts its
 * scores, such as participation.
 */
export const GradeCategorySchema = z.object({
  label: z.string().trim().min(1).max(80),
  percent: z.number().positive().max(100),
  platforms: z.array(AssignmentPlatformId).max(AssignmentPlatformId.options.length).optional(),
  types: z.array(AssignmentType).max(AssignmentType.options.length).optional(),
  /** Each matches a title with words that start with it, case and accents ignored. */
  titleWords: z.array(z.string().trim().min(1).max(60)).max(GRADE_TITLE_WORDS_MAX).optional(),
});
export type GradeCategory = z.infer<typeof GradeCategorySchema>;

/** A letter and the lowest percent that earns it, as the syllabus's scale gives them. */
export const GradeScaleStepSchema = z.object({
  letter: z.string().trim().min(1).max(4),
  min: z.number().min(0).max(100),
});
export type GradeScaleStep = z.infer<typeof GradeScaleStepSchema>;

/**
 * `assignment_courses.gradeWeights`: how the course's syllabus weighs its grade, and where that
 * was read. No categories means the syllabus was read and gives no weights.
 */
export const CourseGradeWeightsSchema = z.object({
  source: z.object({
    title: z.string().trim().min(1).max(300),
    url: z.string().max(2048).optional(),
  }),
  categories: z.array(GradeCategorySchema).max(GRADE_CATEGORIES_MAX),
  scale: z.array(GradeScaleStepSchema).max(GRADE_SCALE_MAX).optional(),
  savedAt: IsoDate,
});
export type CourseGradeWeights = z.infer<typeof CourseGradeWeightsSchema>;

/** The student's current grade in a course, weighted as its syllabus says. */
export const CourseGradeSchema = z.object({
  /** The weighted average of the categories with graded work, out of 100. */
  percent: z.number(),
  /** How much of the course's weight has graded work, out of 100. */
  gradedWeight: z.number(),
  /** The letter for the percent, when the syllabus gives a scale. */
  letter: z.string().nullable(),
});
export type CourseGrade = z.infer<typeof CourseGradeSchema>;
