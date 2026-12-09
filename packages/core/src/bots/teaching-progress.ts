/** How the learner did on one answer, as the tutor judged it. */
export const ANSWER_RESULTS = ["correct", "helped", "wrong", "skipped"] as const;
export type AnswerResult = (typeof ANSWER_RESULTS)[number];

/**
 * Days until the next review after an unaided correct answer, by level. Each success spaced out
 * from the last one moves a concept up a level and doubles or so the gap, the expanding schedule
 * spaced-practice research supports.
 */
export const REVIEW_INTERVAL_DAYS = [0, 1, 3, 7, 16, 35] as const;
const MAX_LEVEL = REVIEW_INTERVAL_DAYS.length - 1;
/** Unaided recall on three spaced occasions: right first, again a day later, again days later. */
export const SECURE_LEVEL = 3;
/** A review this share of its interval early still counts as spaced. */
const EARLY_REVIEW_SHARE = 0.25;
const DAY_MS = 86_400_000;
export const MAX_MISCONCEPTION_LENGTH = 200;

export interface ConceptReview {
  level: number;
  dueAt: Date | null;
  misconception: string | null;
  answerCount: number;
  correctCount: number;
  lastPracticedAt: Date | null;
}

function daysLater(now: Date, days: number): Date {
  return new Date(now.getTime() + days * DAY_MS);
}

/** Whether a correct answer now is a spaced retrieval rather than a repeat in the same sitting. */
function spaced(review: ConceptReview, now: Date): boolean {
  if (review.level === 0 || !review.dueAt) return true;
  const early = REVIEW_INTERVAL_DAYS[review.level]! * EARLY_REVIEW_SHARE * DAY_MS;
  return now.getTime() >= review.dueAt.getTime() - early;
}

/**
 * A concept's review state after one answer. Only unaided, spaced success raises its level;
 * needing help brings it back to tomorrow, and a wrong answer makes it due again at once.
 */
export function reviewAfterAnswer(
  review: ConceptReview,
  answer: { result: AnswerResult; misconception?: string },
  now: Date,
): ConceptReview {
  if (answer.result === "skipped") return review;
  const misconception =
    answer.misconception?.trim().slice(0, MAX_MISCONCEPTION_LENGTH) || review.misconception;
  const answered = { answerCount: review.answerCount + 1, lastPracticedAt: now };
  if (answer.result === "wrong") {
    return { ...review, ...answered, level: 0, dueAt: now, misconception };
  }
  if (answer.result === "helped") {
    const level = Math.min(review.level, 1);
    return { ...review, ...answered, level, dueAt: daysLater(now, 1), misconception };
  }
  const correct = { ...answered, correctCount: review.correctCount + 1 };
  if (!spaced(review, now)) return { ...review, ...correct };
  const level = Math.min(review.level + 1, MAX_LEVEL);
  return {
    ...correct,
    level,
    dueAt: daysLater(now, REVIEW_INTERVAL_DAYS[level]!),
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
