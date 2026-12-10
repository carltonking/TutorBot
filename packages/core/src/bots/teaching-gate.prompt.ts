import { QUIZ_EXPLANATION_MAX_LENGTH } from "@rakazo/contracts";

export function practiceBeforeTeachingRefusal(concept: string): string {
  return `Practice on ${concept} comes after you teach it and call mark_taught, or after the learner answers a diagnostic on it correctly.`;
}

export function diagnosticLimitRefusal(concept: string): string {
  return `Stop probing ${concept}: teach it.`;
}

export function diagnosticStreakRefusal(): string {
  return "Stop probing: teach the concept they need next and call mark_taught before another diagnostic.";
}

export function missedCheckRefusal(concept: string): string {
  return `They already missed a question on ${concept}: teach it and call mark_taught instead of checking again.`;
}

export function teachFirstRefusal(concept: string): string {
  return `The learner wants each concept taught before any question on it: teach ${concept} and call mark_taught, then ask a practice question.`;
}

export function notTaughtRefusal(concept: string): string {
  return `mark_taught records an explanation you just wrote in this turn. Explain ${concept} in plain words with an example first, then call mark_taught.`;
}

export function similarConceptRefusal(existing: string): string {
  return `Use the concept name you already use for this idea: "${existing}".`;
}

export function answerUnrecordedRefusal(concept: string): string {
  return `Your question on ${concept} has no recorded result. If they answered it, call record_answer with the result and your feedback; if they did not, call record_answer with skipped.`;
}

export function feedbackOwedRefusal(concept: string): string {
  return `First give your verdict on their answer about ${concept}: call record_answer with the result and feedback, which the card shows them. If they said they do not know what something in it means, call explain_first instead and explain it.`;
}

export function reactBeforeQuizRefusal(concept: string): string {
  return `They just answered your question on ${concept}. Before a new question, tell them in words how their answer went and why, building on what they did, then ask.`;
}

export function explanationOwedRefusal(about: string | null): string {
  const what = about ? ` ${about}` : " what they asked about";
  return `The learner asked you to explain${what}. Explain its terms and ideas in plain words with a concrete example and end your turn so they can reply; nothing new can be asked until they have.`;
}

export const LESSON_ASK_REFUSAL =
  "During a lesson, ask a question about the course with quiz so it is judged and recorded. To ask anything else, such as what to do next, write it in your reply.";

export const CORRECT_OPTION_WITHOUT_OPTIONS = "correct_option is only for a question with options.";

export const CORRECT_OPTION_NOT_AN_OPTION =
  "Set correct_option to exactly one of the options, copied as written.";

export const QUIZ_EXPLANATION_MISSING = `Give explanation: one or two sentences, under ${QUIZ_EXPLANATION_MAX_LENGTH} characters, on why the correct option is right.`;

export const FEEDBACK_MISSING = `Give feedback: whether it was right and why, in one or two sentences under ${QUIZ_EXPLANATION_MAX_LENGTH} characters. The card shows it to them.`;

export const ANSWERED_NOT_SKIPPED =
  "They answered this question: record how they did, or call explain_first if they asked what something in it means.";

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
