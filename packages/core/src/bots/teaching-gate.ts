import { QUIZ_EXPLANATION_MAX_LENGTH } from "@rakazo/contracts";
import {
  ANSWERED_NOT_SKIPPED,
  answerUnrecordedRefusal,
  CORRECT_OPTION_NOT_AN_OPTION,
  CORRECT_OPTION_WITHOUT_OPTIONS,
  diagnosticLimitRefusal,
  diagnosticStreakRefusal,
  explanationOwedRefusal,
  FEEDBACK_MISSING,
  feedbackOwedRefusal,
  LESSON_ASK_REFUSAL,
  missedCheckRefusal,
  practiceBeforeTeachingRefusal,
  QUIZ_EXPLANATION_MISSING,
  reactBeforeQuizRefusal,
  similarConceptRefusal,
  teachFirstRefusal,
} from "./teaching-gate.prompt.js";
import type { AnswerResult } from "./teaching-progress.js";

export const MAX_DIAGNOSTIC_PROBES = 3;
/** Diagnostic questions in a row, on any concepts, before the tutor must teach something. */
export const MAX_DIAGNOSTIC_STREAK = 3;
const MAX_CONCEPT_KEY_LENGTH = 120;
/** A question or request still waiting on the tutor after this long was left behind. */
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

/** Edit distance, stopping early once it passes `limit`. */
function withinEdits(a: string, b: string, limit: number): boolean {
  if (Math.abs(a.length - b.length) > limit) return false;
  let previous = Array.from({ length: b.length + 1 }, (_, index) => index);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    let best = i;
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      const value = Math.min(previous[j]! + 1, row[j - 1]! + 1, previous[j - 1]! + cost);
      row.push(value);
      best = Math.min(best, value);
    }
    if (best > limit) return false;
    previous = row;
  }
  return previous[b.length]! <= limit;
}

/**
 * An existing concept a new key is only a variant spelling of ("limit" for "limits"), so a
 * renamed concept cannot start over with no probes asked and nothing missed. Short keys are
 * left alone: "sin" and "sinh" are different ideas.
 */
export function similarConcept<T extends { key: string }>(
  key: string,
  existing: readonly T[],
): T | undefined {
  return existing.find((concept) => {
    if (concept.key === key) return false;
    const shorter = Math.min(concept.key.length, key.length);
    const limit = shorter >= 8 ? 2 : shorter >= 5 ? 1 : 0;
    return limit > 0 && withinEdits(concept.key, key, limit);
  });
}

export type QuizPurpose = "diagnostic" | "practice";

/** The earliest time an asked question or explanation request still counts as waiting. */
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

/** The tutor's latest question, and whether its result and verdict are recorded. */
export interface LatestQuestion {
  concept: string;
  state: QuizQuestionState;
  /** A result is recorded for it and, unless skipped, its verdict is on the card. */
  settled: boolean;
}

/** What the tutor owes the learner before it may ask anything new, from the product's record. */
export interface TeachingDebt {
  latest?: LatestQuestion;
  /** What the learner asked to have explained, while the explanation is owed. */
  explanation?: { about: string | null };
}

/** What the tutor still owes before it may ask another question, if anything. */
export function owedBeforeAsking(debt: TeachingDebt): string | undefined {
  if (debt.explanation) return explanationOwedRefusal(debt.explanation.about);
  const { latest } = debt;
  if (!latest || latest.settled) return undefined;
  if (latest.state === "asked") return answerUnrecordedRefusal(latest.concept);
  if (latest.state === "answered") return feedbackOwedRefusal(latest.concept);
  return undefined;
}

/**
 * The reason a graded question must wait, or undefined when it may be asked. The learner hears a
 * verdict on every answer and gets an explanation they asked for before the next question;
 * practice needs the concept taught or shown known; and a check comes before teaching only while
 * the learner has not asked to be taught first and has not already missed one on it.
 */
export function quizRefusal(input: {
  concept: string;
  purpose: QuizPurpose;
  debt: TeachingDebt;
  taught: boolean;
  /** The learner has answered a question on it correctly. */
  known: boolean;
  /** The learner has answered on it without ever getting it right. */
  missed: boolean;
  probeCount: number;
  /** Diagnostics asked since the tutor last taught anything. */
  diagnosticStreak: number;
  /** The learner's saved preference to be taught a concept before any question on it. */
  teachFirst: boolean;
  /** An existing concept this one is a variant spelling of. */
  similar?: string;
  /** The concept of an answer the learner gave that the tutor has not yet written anything about. */
  unanswered?: string;
}): string | undefined {
  const owed = owedBeforeAsking(input.debt);
  if (owed) return owed;
  if (input.unanswered) return reactBeforeQuizRefusal(input.unanswered);
  if (input.similar) return similarConceptRefusal(input.similar);
  if (input.purpose === "practice") {
    return input.taught || input.known ? undefined : practiceBeforeTeachingRefusal(input.concept);
  }
  if (input.taught || input.known) return undefined;
  if (input.teachFirst) return teachFirstRefusal(input.concept);
  if (input.missed) return missedCheckRefusal(input.concept);
  if (input.probeCount >= MAX_DIAGNOSTIC_PROBES) return diagnosticLimitRefusal(input.concept);
  if (input.diagnosticStreak >= MAX_DIAGNOSTIC_STREAK) return diagnosticStreakRefusal();
  return undefined;
}

/**
 * The reason a course tutor's ask_user card must wait, or undefined. Nothing new is asked while
 * a verdict or an explanation is owed, and during a lesson every question goes through quiz,
 * where it is judged and recorded, never ask_user: a card the learner answers in words would
 * otherwise be graded with no record.
 */
export function askUserRefusal(input: {
  debt: TeachingDebt;
  /** The tutor asked a graded question recently. */
  inLesson: boolean;
}): string | undefined {
  return owedBeforeAsking(input.debt) ?? (input.inLesson ? LESSON_ASK_REFUSAL : undefined);
}

/** The fewest characters a tutor writes in its turn that can teach a concept, with an example. */
export const MIN_TEACHING_LENGTH = 150;

/** The shortest feedback that can say whether an answer was right and why. */
export const MIN_FEEDBACK_LENGTH = 15;

/**
 * Why the tutor's result for its open question is refused, or undefined. A question the learner
 * answered, on its card or by writing anything in the chat since, cannot be skipped; any other
 * result needs feedback long enough to say whether it was right and why, which the card shows.
 */
export function recordAnswerRefusal(input: {
  result: AnswerResult;
  feedback?: string;
  /** The learner answered it, or wrote anything in the chat since it was asked. */
  answered: boolean;
}): string | undefined {
  if (input.result === "skipped") return input.answered ? ANSWERED_NOT_SKIPPED : undefined;
  return (input.feedback?.trim().length ?? 0) < MIN_FEEDBACK_LENGTH ? FEEDBACK_MISSING : undefined;
}

/** A typed answer longer than this is an attempt, even when it mentions not knowing a term. */
const EXPLANATION_REQUEST_MAX_LENGTH = 160;

/**
 * Ways of saying "I don't know what this means" in English, Spanish and French, matched after
 * accents are removed. Deliberately short: anything else waits for the tutor's verdict.
 */
const EXPLANATION_REQUESTS = [
  /\b(don'?t|do not|dont)\s+(really\s+)?know\s+what\b/,
  /\b(idk|dunno)\s+what\b/,
  /\bnot\s+(really\s+)?familiar\s+with\b/,
  /\bnever\s+(heard|seen|learned|learnt|covered|studied)\s+(of|that|this|the|it|about)\b/,
  /\b(haven'?t|have\s+not|didn'?t|did\s+not)\s+(learned|learnt|learn|covered|cover|studied|study)\s+(that|this|it|the|those|these)\b/,
  /\bno\s+(idea|clue)\s+what\b/,
  /\bnot\s+sure\s+what\s+(you\s+mean|(that|this|it)\s+(is|means)|.{1,40}\bmeans?\b)/,
  /\bwhat\s+(does|do|is|are)\b.*\bmean\b/,
  // A bare "what is X?" about a word, not a worked value such as "what is 6x?". Without the
  // question mark only a short one: a longer "what's left is ..." is an attempt.
  /^((so|um+|uh+|wait|sorry)[,.]?\s+)?what('?s|\s+is|\s+are)\s+([^.!?\d$=^]{1,60}\?+|[^.!?\d$=^,]{1,30})$/,
  /\b(don'?t|do not|dont)\s+(get|understand)\s+(what|the\s+question)\b/,
  /^((sorry|um+|uh+|hmm+)[,.]?\s+)?(please\s+|pls\s+|plz\s+)?((can|could)\s+(you|u)\s+(please\s+|pls\s+)?)?explain\b/,
  /\bno\s+se\s+(que|lo\s+que)\s+(significa|es|son|quiere)\b/,
  /\bque\s+(significa|quiere\s+decir)\b/,
  /\bno\s+(lo\s+|la\s+)?conozco\b/,
  /\bnunca\s+(he|habia)\s+oido\b/,
  /\b(puedes|podrias)\s+explicar/,
  /^explica(me)?\b/,
  /\bje\s+ne\s+sais\s+pas\s+ce\s+que\b/,
  /\bje\s+ne\s+connais\s+pas\b/,
  /\bjamais\s+entendu\b/,
  /\b(que|ca)\s+veut\s+dire\b/,
  /\b(peux-tu|pouvez-vous|tu\s+peux)\s+(m'|me\s+)?expliquer\b/,
  /^explique/,
];

/**
 * Whether a typed answer to a tutor's question says the learner does not know what something in
 * it means. It is then handled like the card's explain-first option: the tutor owes an
 * explanation before it may ask anything new, whatever it decides to record.
 */
export function asksForExplanation(answer: string): boolean {
  const text = answer
    .trim()
    .toLowerCase()
    .normalize("NFKD")
    .replace(/\p{M}+/gu, "")
    .replace(/[\u2018\u2019]/g, "'");
  if (!text || text.length > EXPLANATION_REQUEST_MAX_LENGTH) return false;
  return EXPLANATION_REQUESTS.some((pattern) => pattern.test(text));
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
