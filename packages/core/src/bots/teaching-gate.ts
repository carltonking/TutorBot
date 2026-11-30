import {
  diagnosticLimitRefusal,
  LESSON_MISSING_EXAMPLES,
  LESSON_MISSING_EXPLANATION,
  practiceBeforeTeachingRefusal,
} from "./teaching-gate.prompt.js";

export const MAX_DIAGNOSTIC_PROBES = 3;
const MIN_EXPLANATION_CHARS = 80;
const MAX_CONCEPT_KEY_LENGTH = 120;

/** "Integration by Parts" and "integration-by-parts" are one concept. */
export function conceptKey(concept: string): string {
  return concept
    .toLowerCase()
    .normalize("NFKD")
    .replace(/\p{M}+/gu, "")
    .replace(/[^\p{L}\p{N}]+/gu, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, MAX_CONCEPT_KEY_LENGTH);
}

export type QuizPurpose = "diagnostic" | "practice";

/** The reason a graded question must wait, or undefined when it may be asked. */
export function quizRefusal(input: {
  concept: string;
  purpose: QuizPurpose;
  taught: boolean;
  probeCount: number;
}): string | undefined {
  if (input.purpose === "practice") {
    return input.taught ? undefined : practiceBeforeTeachingRefusal(input.concept);
  }
  return input.probeCount >= MAX_DIAGNOSTIC_PROBES
    ? diagnosticLimitRefusal(input.concept)
    : undefined;
}

/**
 * What a lesson still lacks, judged on the tutor's own messages since the last lesson, oldest
 * first: an explanation, then Example 1, then Example 2. Undefined when it is complete.
 */
export function lessonGap(messages: readonly string[]): string | undefined {
  const text = messages.join("\n\n");
  const first = /example\s*1\b/i.exec(text);
  if (!first) return LESSON_MISSING_EXAMPLES;
  if (!/example\s*2\b/i.test(text.slice(first.index))) return LESSON_MISSING_EXAMPLES;
  return text.slice(0, first.index).trim().length >= MIN_EXPLANATION_CHARS
    ? undefined
    : LESSON_MISSING_EXPLANATION;
}

/** Shortest reply that can say whether an answer was right and why. */
export const MIN_FEEDBACK_LENGTH = 20;

/**
 * Whether a new question would skip feedback: the learner just answered the tutor's last
 * question and the tutor has not yet written anything about that answer in this reply.
 */
export function feedbackMissing(input: {
  lastQuestionAnswered: boolean;
  replySoFar: string;
}): boolean {
  return input.lastQuestionAnswered && input.replySoFar.trim().length < MIN_FEEDBACK_LENGTH;
}
