/**
 * A course's current grade, weighted as its syllabus says: each category's score is the points
 * earned over the points possible of its graded work, and the grade is the weighted average of
 * the categories with graded work so far.
 */
import type {
  CourseGrade,
  CourseGradeWeights,
  GradeCategory,
  GradeScaleStep,
} from "@rakazo/contracts";
import { searchable } from "./assignment-dashboard.js";

/** What the grade reads of an assignment: a saved row or the dashboard's view of it. */
export interface GradedWork {
  platform: string;
  type: string;
  title: string;
  status: string;
  score: number | null;
  points: number | null;
}

/** Has a score out of some points. Excused work counts toward no grade. */
export function isGraded(work: GradedWork): boolean {
  return (
    work.score !== null &&
    work.points !== null &&
    work.points > 0 &&
    Number.isFinite(work.score) &&
    work.status !== "excused"
  );
}

/** The text's words, lower-cased and without accents, each followed by a space. */
function words(text: string): string {
  return ` ${(searchable(text).match(/[\p{L}\p{N}]+/gu) ?? []).join(" ")}`;
}

/** The title has the phrase's words in a row, the last one as the start of a word. */
function hasTitleWords(title: string, phrase: string): boolean {
  const wanted = words(phrase);
  return wanted.length > 1 && title.includes(wanted);
}

function matches(category: GradeCategory, work: GradedWork, title: string): boolean {
  const { platforms, types, titleWords } = category;
  if (!platforms?.length && !types?.length && !titleWords?.length) return false;
  return (
    (!platforms?.length || (platforms as readonly string[]).includes(work.platform)) &&
    (!types?.length || (types as readonly string[]).includes(work.type)) &&
    (!titleWords?.length || titleWords.some((phrase) => hasTitleWords(title, phrase)))
  );
}

/** The first category whose rules the assignment matches, or -1 for none. */
export function gradeCategoryIndex(categories: readonly GradeCategory[], work: GradedWork): number {
  const title = words(work.title);
  return categories.findIndex((category) => matches(category, work, title));
}

export interface GradeCategoryTotals {
  label: string;
  percent: number;
  /** Assignments in the category, graded or not. */
  items: number;
  graded: number;
  score: number;
  points: number;
}

/** Each category's work and graded totals, and how much graded work no category takes. */
export function gradeCategoryTotals(
  categories: readonly GradeCategory[],
  work: readonly GradedWork[],
): { categories: GradeCategoryTotals[]; unmatchedGraded: number } {
  const totals = categories.map(({ label, percent }) => ({
    label,
    percent,
    items: 0,
    graded: 0,
    score: 0,
    points: 0,
  }));
  let unmatchedGraded = 0;
  for (const item of work) {
    const total = totals[gradeCategoryIndex(categories, item)];
    const graded = isGraded(item);
    if (!total) {
      if (graded) unmatchedGraded += 1;
      continue;
    }
    total.items += 1;
    if (!graded) continue;
    total.graded += 1;
    total.score += item.score!;
    total.points += item.points!;
  }
  return { categories: totals, unmatchedGraded };
}

/**
 * The current grade, or null when the course has no weights or no graded work in any category.
 * Categories without graded work yet leave the average, so it is renormalized by the weight
 * graded so far.
 */
export function courseGrade(
  weights: CourseGradeWeights | null,
  work: readonly GradedWork[],
): CourseGrade | null {
  if (!weights?.categories.length) return null;
  const { categories } = gradeCategoryTotals(weights.categories, work);
  const totalWeight = categories.reduce((sum, category) => sum + category.percent, 0);
  let gradedWeight = 0;
  let weighted = 0;
  for (const category of categories) {
    if (!category.points) continue;
    gradedWeight += category.percent;
    weighted += (category.percent * category.score) / category.points;
  }
  if (!gradedWeight) return null;
  const percent = (weighted / gradedWeight) * 100;
  return {
    percent,
    gradedWeight: (gradedWeight / totalWeight) * 100,
    letter: weights.scale ? gradeLetter(weights.scale, percent) : null,
  };
}

/**
 * The scale's letter for a percent, read at the one decimal the dashboard shows so the letter
 * agrees with the number beside it. Null below the scale's lowest step.
 */
export function gradeLetter(scale: readonly GradeScaleStep[], percent: number): string | null {
  const shown = Math.round(percent * 10) / 10;
  const steps = [...scale].sort((a, b) => b.min - a.min);
  return steps.find((step) => shown >= step.min)?.letter ?? null;
}
