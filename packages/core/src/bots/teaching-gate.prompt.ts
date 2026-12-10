import { QUIZ_EXPLANATION_MAX_LENGTH } from "@rakazo/contracts";

export function practiceBeforeTeachingRefusal(concept: string): string {
  return `Practice on ${concept} comes after it is taught or they answer a diagnostic on it correctly. Teach it in words now and call mark_taught, then ask.`;
}

export function diagnosticLimitRefusal(concept: string): string {
  return `Stop probing ${concept}. Teach it in words now and call mark_taught, then ask a practice question.`;
}

export function diagnosticStreakRefusal(): string {
  return "Stop probing. Teach the concept they need next in words and call mark_taught, then ask a practice question on it.";
}

export function missedCheckRefusal(concept: string): string {
  return `They already missed a question on ${concept}. Teach it in words now and call mark_taught, then ask a practice question.`;
}

export function teachFirstRefusal(concept: string): string {
  return `The learner wants each concept taught before any question on it: teach ${concept} and call mark_taught, then ask a practice question.`;
}

export function notTaughtRefusal(concept: string): string {
  return `mark_taught records an explanation you just wrote in this turn. Explain ${concept} in plain words with an example first, then call mark_taught.`;
}

export function similarConceptRefusal(existing: string): string {
  return `You already have a concept for this idea. Call quiz again with concept "${existing}".`;
}

export function answerUnrecordedRefusal(concept: string): string {
  return `Your question on ${concept} has no recorded result. Call record_answer now: with the result and your feedback if they answered it, or with skipped if they did not. Then ask again.`;
}

export function feedbackOwedRefusal(concept: string): string {
  return `Their answer about ${concept} has no verdict yet. If they said they do not know what something in it means, call explain_first and explain it; otherwise call record_answer now with the result and feedback, which the card shows them.`;
}

export const CARD_FEEDBACK_NOTE =
  "Their card now shows your verdict and feedback. Before any new question, write a sentence or two in the chat that builds on it, such as what the next problem will test. Do not repeat the feedback or say where it is shown.";

export function reactBeforeQuizRefusal(concept: string): string {
  return `They answered your question on ${concept} and have not heard from you in the chat since; feedback on a card does not count. Write to them now about their answer: what was right, what to fix and why, building on what they did. Do not mention this rule. Then call quiz again.`;
}

/**
 * Leads the reason a lesson rule holds a question card back. The hold is a normal result, so the
 * tutor follows it instead of telling the learner a card is broken.
 */
export function questionHeld(reason: string): string {
  return `The card was held, not shown. Nothing is broken, so never tell them a card failed or would not load. ${reason}`;
}

/**
 * Leads the reason a quiz card is held back. Its question waits for its card: asked in the chat
 * instead, it would skip the rule that held it and leave no answer to record.
 */
export function quizHeld(reason: string): string {
  return questionHeld(`${reason} Do not ask the question in the chat instead.`);
}

/**
 * Continues a turn that ended while a held quiz card was still unseen. `needs` is what the hold
 * waited on: words on the learner's last answer, or teaching the concept first.
 */
export function heldQuizUnseen(concept: string, needs: "words" | "teaching"): string {
  const next =
    needs === "words"
      ? "Call quiz with it now."
      : `Teach ${concept} in plain words with an example, call mark_taught, then call quiz with your question.`;
  return `Your question on ${concept} was held, and the learner has not seen it. ${next} Do not ask it in the chat.`;
}

export function explanationOwedRefusal(about: string | null): string {
  const what = about ? ` ${about}` : " what they asked about";
  return `The learner asked you to explain${what}, and nothing new can be asked until they reply to your explanation. Explain its terms and ideas in plain words with a concrete example, then end your turn.`;
}

export const LESSON_ASK_REFUSAL =
  "During a lesson, ask a question about the course with quiz so it is judged and recorded. To ask anything else, such as what to do next, write it in your reply.";

export const CORRECT_OPTION_WITHOUT_OPTIONS =
  "correct_option is only for a question with options. Remove it, or add the options.";

export const CORRECT_OPTION_NOT_AN_OPTION =
  "Set correct_option to exactly one of the options, copied as written.";

export const QUIZ_EXPLANATION_MISSING = `Give explanation: one or two sentences, under ${QUIZ_EXPLANATION_MAX_LENGTH} characters, on why the correct option is right.`;

export const FEEDBACK_MISSING = `The card shows them your feedback. Call record_answer again with feedback that says whether it was right and why, in one or two sentences under ${QUIZ_EXPLANATION_MAX_LENGTH} characters.`;

export const ANSWERED_NOT_SKIPPED =
  "They answered this question, so it cannot be skipped. Call record_answer with how they did, or call explain_first if they asked what something in it means.";

/** Returned when record_answer records an answer to a question that had no card. */
export const ANSWER_OFF_CARD_NOTE =
  "No card shows this result. Tell them in your reply whether it was right and why.";

/** Added to the learner's pick when the run resumes after the card judged it. */
export function quizVerdictNote(verdict: { correct: boolean; answer: string }): string {
  return verdict.correct
    ? "The card told them this is correct, showed your explanation, and recorded it."
    : `The card told them this is not correct, that the answer is ${verdict.answer}, showed your explanation, and recorded it. Find the misconception behind their pick before moving on. If your answer key was wrong, fix the record with correct_verdict.`;
}

/** Added to the learner's pick when they asked for the question to be explained first. */
export const QUIZ_EXPLAIN_FIRST_NOTE =
  "They want the terms and ideas in this question explained before they answer. Explain them in plain words with a concrete example and end your turn so they can reply; nothing new can be asked until they have.";

/** The label of the explain-first option on a quiz card, as the run and older clients see it. */
export const QUIZ_EXPLAIN_FIRST_LABEL = "Explain this first";
