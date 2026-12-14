import * as z from "zod";
import { Id, IsoDate } from "../ids.js";

/** A course tutor's lesson, open or done. Working means the tutor has a turn under way. */
export const LESSON_STATES = ["working", "waiting_on_learner", "done"] as const;
export const LessonStateSchema = z.enum(LESSON_STATES);
export type LessonState = z.infer<typeof LessonStateSchema>;

/** Open lessons one course tutor may have at once; done lessons do not count. */
export const MAX_OPEN_LESSONS = 6;
export const LESSON_TITLE_MIN_LENGTH = 3;
export const LESSON_TITLE_MAX_LENGTH = 60;
export const LESSON_PLAN_MAX_STEPS = 12;
export const LESSON_STEP_MAX_LENGTH = 200;

export const LessonTitleSchema = z
  .string()
  .trim()
  .min(LESSON_TITLE_MIN_LENGTH)
  .max(LESSON_TITLE_MAX_LENGTH);

export const LessonStepSchema = z.object({
  text: z.string().trim().min(1).max(LESSON_STEP_MAX_LENGTH),
  status: z.enum(["done", "doing", "todo"]),
});
export type LessonStep = z.infer<typeof LessonStepSchema>;

export const LessonPlanSchema = z.object({
  steps: z.array(LessonStepSchema).max(LESSON_PLAN_MAX_STEPS),
});
export type LessonPlan = z.infer<typeof LessonPlanSchema>;

/** One lesson as the sidebar lists it under its tutor. */
export const LessonSummarySchema = z.object({
  id: Id,
  botId: Id,
  title: z.string(),
  state: LessonStateSchema,
  unread: z.boolean(),
  updatedAt: IsoDate,
});
export type LessonSummary = z.infer<typeof LessonSummarySchema>;

/** One lesson with its plan, for the plan card at the top of its chat. */
export const LessonDetailSchema = LessonSummarySchema.extend({
  plan: LessonPlanSchema,
  resolvedAt: IsoDate.nullable(),
});
export type LessonDetail = z.infer<typeof LessonDetailSchema>;

/** The same title, whatever its case, spacing or punctuation, names the same lesson. */
export function normalizeLessonTitle(title: string): string {
  return title
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}
