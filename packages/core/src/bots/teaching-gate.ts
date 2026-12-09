import { QUIZ_EXPLANATION_MAX_LENGTH } from "@rakazo/contracts";
import {
  answerUnrecordedRefusal,
  CORRECT_OPTION_NOT_AN_OPTION,
  CORRECT_OPTION_WITHOUT_OPTIONS,
  diagnosticLimitRefusal,
  explanationOwedRefusal,
  feedbackOwedRefusal,
  practiceBeforeTeachingRefusal,
  QUIZ_EXPLANATION_MISSING,
} from "./teaching-gate.prompt.js";

export const MAX_DIAGNOSTIC_PROBES = 3;
const MAX_CONCEPT_KEY_LENGTH = 120;
/** A question still waiting on the tutor after this long was left behind, and no longer blocks. */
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

/** The earliest time an asked question still counts as waiting on the tutor. */
export function openQuestionSince(now: Date): Date {
  return new Date(now.getTime() - OPEN_QUESTION_HOURS * 3_600_000);
}

/**
 * Where a tutor's latest question stands. asked: no answer yet. judged: the card judged a
 * picked option and showed the verdict. answered: a written or typed answer only the tutor can
 * judge. explain: the learner asked for the question's ideas to be explained first.
 */
export const QUIZ_QUESTION_STATES = ["asked", "judged", "answered", "explain"] as const;
export type QuizQuestionState = (typeof QUIZ_QUESTION_STATES)[number];

/** The tutor's latest question, and what the tutor has done since the learner answered it. */
export interface LatestQuestion {
  concept: string;
  state: QuizQuestionState;
  /** The tutor called record_answer for it. */
  recorded: boolean;
  /** The tutor has written to the learner since they answered, where they can see it. */
  repliedSince: boolean;
}

/** What the tutor still owes on its latest question before it may ask another, if anything. */
function owedOnLatest(latest: LatestQuestion | undefined): string | undefined {
  if (!latest) return undefined;
  if (latest.state === "asked" && !latest.recorded) return answerUnrecordedRefusal(latest.concept);
  if (latest.state === "explain" && !latest.repliedSince) {
    return explanationOwedRefusal(latest.concept);
  }
  if (latest.state === "answered" && (!latest.recorded || !latest.repliedSince)) {
    return feedbackOwedRefusal(latest.concept);
  }
  return undefined;
}

/**
 * The reason a graded question must wait, or undefined when it may be asked. The learner hears
 * back on every answer and gets an explanation they asked for before the next question, and
 * practice needs the concept taught or shown known.
 */
export function quizRefusal(input: {
  concept: string;
  purpose: QuizPurpose;
  latest?: LatestQuestion;
  taught: boolean;
  /** The learner has answered a question on it correctly. */
  known: boolean;
  probeCount: number;
}): string | undefined {
  const owed = owedOnLatest(input.latest);
  if (owed) return owed;
  if (input.purpose === "practice") {
    return input.taught || input.known ? undefined : practiceBeforeTeachingRefusal(input.concept);
  }
  return input.probeCount >= MAX_DIAGNOSTIC_PROBES
    ? diagnosticLimitRefusal(input.concept)
    : undefined;
}

/**
 * What is wrong with a quiz's answer key, or undefined. A multiple-choice question names exactly
 * one of its options as correct and says why, so the card can judge the pick and explain it; a
 * written question has no options to name.
 */
export function quizAnswerKeyError(input: {
  options?: readonly string[];
  correctOption?: string;
  explanation?: string;
}): string | undefined {
  const explanation = input.explanation?.trim() ?? "";
  if (!input.options?.length) {
    return input.correctOption === undefined ? undefined : CORRECT_OPTION_WITHOUT_OPTIONS;
  }
  const correct = input.correctOption?.trim();
  if (!correct || input.options.filter((option) => option.trim() === correct).length !== 1) {
    return CORRECT_OPTION_NOT_AN_OPTION;
  }
  if (!explanation || explanation.length > QUIZ_EXPLANATION_MAX_LENGTH) {
    return QUIZ_EXPLANATION_MISSING;
  }
  return undefined;
}
