import { DAY_MS, instantOfWallTime, validTimezoneOrUtc, wallTime } from "../primitives/time.js";

/** How the learner did on one answer, as the tutor judged it. */
export const ANSWER_RESULTS = ["correct", "helped", "wrong", "skipped"] as const;
export type AnswerResult = (typeof ANSWER_RESULTS)[number];

/**
 * Days until the next review after an unaided correct answer, by level. Each success on a later
 * day moves a concept up a level and about doubles the gap: a design choice following the finding
 * that the best gap between reviews grows with how long the material must be remembered.
 */
export const REVIEW_INTERVAL_DAYS = [0, 1, 3, 7, 16, 35] as const;
const MAX_LEVEL = REVIEW_INTERVAL_DAYS.length - 1;
/**
 * Unaided recall on four separate days, each near its review day: right first, again the next
 * day, then about three and seven days after that, so never in under ten days.
 */
export const SECURE_LEVEL = 4;
/** A review this share of its interval early, in whole days, still counts as spaced. */
const EARLY_REVIEW_SHARE = 0.25;
export const MAX_MISCONCEPTION_LENGTH = 200;

export interface ConceptReview {
  level: number;
  dueAt: Date | null;
  misconception: string | null;
  answerCount: number;
  correctCount: number;
  lastPracticedAt: Date | null;
}

/** The learner's calendar day of an instant in their time zone, counted in days. */
function localDay(instant: Date, zone: string): number {
  return Math.floor(wallTime(instant.getTime(), zone) / DAY_MS);
}

/** Midnight in the learner's zone, `days` after the day of `now`. */
function dayStart(now: Date, days: number, zone: string): Date {
  return new Date(instantOfWallTime((localDay(now, zone) + days) * DAY_MS, zone));
}

/**
 * Whether a correct answer now is a spaced retrieval rather than a repeat in the same sitting: it
 * comes on a later calendar day in the learner's zone than their last answer on the concept and,
 * above level 0, no earlier than a quarter of the interval (in whole days) before its review day.
 */
function spaced(review: ConceptReview, now: Date, zone: string): boolean {
  if (!review.lastPracticedAt) return true;
  const today = localDay(now, zone);
  if (today <= localDay(review.lastPracticedAt, zone)) return false;
  if (review.level === 0 || !review.dueAt) return true;
  const early = Math.floor(REVIEW_INTERVAL_DAYS[review.level]! * EARLY_REVIEW_SHARE);
  return today >= localDay(review.dueAt, zone) - early;
}

/**
 * A concept's review state after one answer. Only unaided, spaced success raises its level, so a
 * concept missed today leaves level 0 only with a correct answer on a later day. Needing help
 * brings it back the next day, and a wrong answer makes it due again at once. Review days start
 * at midnight in the learner's zone.
 */
export function reviewAfterAnswer(
  review: ConceptReview,
  answer: { result: AnswerResult; misconception?: string },
  now: Date,
  timeZone = "UTC",
): ConceptReview {
  if (answer.result === "skipped") return review;
  const zone = validTimezoneOrUtc(timeZone);
  const misconception =
    answer.misconception?.trim().slice(0, MAX_MISCONCEPTION_LENGTH) || review.misconception;
  const answered = { answerCount: review.answerCount + 1, lastPracticedAt: now };
  if (answer.result === "wrong") {
    return { ...review, ...answered, level: 0, dueAt: now, misconception };
  }
  if (answer.result === "helped") {
    const level = Math.min(review.level, 1);
    return { ...review, ...answered, level, dueAt: dayStart(now, 1, zone), misconception };
  }
  const correct = { ...answered, correctCount: review.correctCount + 1 };
  if (!spaced(review, now, zone)) return { ...review, ...correct };
  const level = Math.min(review.level + 1, MAX_LEVEL);
  return {
    ...correct,
    level,
    dueAt: dayStart(now, REVIEW_INTERVAL_DAYS[level]!, zone),
    misconception: null,
  };
}

export interface ConceptProgress {
  label: string;
  level: number;
  dueAt: Date | null;
  taughtAt: Date | null;
  answerCount: number;
  misconception: string | null;
}

export interface CourseProgress {
  due: ConceptProgress[];
  learning: ConceptProgress[];
  secure: ConceptProgress[];
  untried: ConceptProgress[];
}

/**
 * The learner's concepts in this course by what the tutor should do with them: review the due
 * ones (most overdue first), keep practicing those still being learned, and try the taught ones
 * never practiced.
 */
export function courseProgress(concepts: readonly ConceptProgress[], now: Date): CourseProgress {
  const progress: CourseProgress = { due: [], learning: [], secure: [], untried: [] };
  for (const concept of concepts) {
    if (concept.answerCount === 0) {
      if (concept.taughtAt) progress.untried.push(concept);
    } else if (concept.dueAt && concept.dueAt <= now) progress.due.push(concept);
    else if (concept.level >= SECURE_LEVEL) progress.secure.push(concept);
    else progress.learning.push(concept);
  }
  progress.due.sort((a, b) => a.dueAt!.getTime() - b.dueAt!.getTime());
  return progress;
}
