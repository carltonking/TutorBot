import {
  answerUnrecordedRefusal,
  diagnosticLimitRefusal,
  practiceBeforeTeachingRefusal,
} from "./teaching-gate.prompt.js";

export const MAX_DIAGNOSTIC_PROBES = 3;
const MAX_CONCEPT_KEY_LENGTH = 120;
/** A question still waiting for its result after this long was left unanswered, not missed. */
export const OPEN_QUESTION_HOURS = 12;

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

/** The earliest time an asked question still counts as waiting for its result. */
export function openQuestionSince(now: Date): Date {
  return new Date(now.getTime() - OPEN_QUESTION_HOURS * 3_600_000);
}

/**
 * The reason a graded question must wait, or undefined when it may be asked. Every answer is
 * judged before the next question, and practice needs the concept taught or shown known.
 */
export function quizRefusal(input: {
  concept: string;
  purpose: QuizPurpose;
  /** The concept of an earlier question whose result is not recorded yet. */
  unrecorded?: string;
  taught: boolean;
  /** The learner has answered a question on it correctly. */
  known: boolean;
  probeCount: number;
}): string | undefined {
  if (input.unrecorded) return answerUnrecordedRefusal(input.unrecorded);
  if (input.purpose === "practice") {
    return input.taught || input.known ? undefined : practiceBeforeTeachingRefusal(input.concept);
  }
  return input.probeCount >= MAX_DIAGNOSTIC_PROBES
    ? diagnosticLimitRefusal(input.concept)
    : undefined;
}
