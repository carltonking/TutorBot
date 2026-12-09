import { QUIZ_EXPLANATION_MAX_LENGTH } from "@rakazo/contracts";

export function practiceBeforeTeachingRefusal(concept: string): string {
  return `Practice on ${concept} comes after you teach it and call mark_taught, or after the learner answers a diagnostic on it correctly.`;
}

export function diagnosticLimitRefusal(concept: string): string {
  return `Stop probing ${concept}: teach it.`;
}

export function answerUnrecordedRefusal(concept: string): string {
  return `Your question on ${concept} has no answer on its card. If they answered it in chat, tell them whether it was right and why and call record_answer; if they did not answer it, call record_answer with skipped.`;
}

export function feedbackOwedRefusal(concept: string): string {
  return `First reply to the learner's answer on ${concept}: tell them in a message whether it was right and why, and call record_answer. If this refusal repeats, end your turn with that reply and ask the next question after they respond.`;
}

export function explanationOwedRefusal(concept: string): string {
  return `The learner asked you to explain the question on ${concept} first. Explain its terms and ideas in plain words with a concrete example, and check it makes sense, before any new question. If this refusal repeats, end your turn with the explanation.`;
}

export const CORRECT_OPTION_WITHOUT_OPTIONS = "correct_option is only for a question with options.";

export const CORRECT_OPTION_NOT_AN_OPTION =
  "Set correct_option to exactly one of the options, copied as written.";

export const QUIZ_EXPLANATION_MISSING = `Give explanation: one or two sentences, under ${QUIZ_EXPLANATION_MAX_LENGTH} characters, on why the correct option is right.`;

/** Added to the learner's pick when the run resumes after the card judged it. */
export function quizVerdictNote(verdict: { correct: boolean; answer: string }): string {
  return verdict.correct
    ? "The card told them this is correct, showed your explanation, and recorded it."
    : `The card told them this is not correct, that the answer is ${verdict.answer}, showed your explanation, and recorded it. Find the misconception behind their pick before moving on.`;
}

/** Added to the learner's pick when they asked for the question to be explained first. */
export const QUIZ_EXPLAIN_FIRST_NOTE =
  "They want the terms and ideas in this question explained before they answer. Explain them in plain words with a concrete example and check it landed before asking anything new.";

/** The label of the explain-first option on a quiz card, as the run and older clients see it. */
export const QUIZ_EXPLAIN_FIRST_LABEL = "Explain this first";
