import type { ConnectorTool } from "@rakazo/adapter-kit";
import { QUIZ_EXPLANATION_MAX_LENGTH, TEACHING_TOOL_NAMES } from "@rakazo/contracts";
import { ANSWER_RESULTS, MAX_MISCONCEPTION_LENGTH, MIN_FEEDBACK_LENGTH } from "@rakazo/core";

export const QUIZ_TOOL = "quiz";
export const MARK_TAUGHT_TOOL = "mark_taught";
export const RECORD_ANSWER_TOOL = "record_answer";
export const EXPLAIN_FIRST_TOOL = "explain_first";
export const CORRECT_VERDICT_TOOL = "correct_verdict";
export const TEACH_FIRST_TOOL = "teach_first";
export const TEACHING_TOOL_NAME_SET: ReadonlySet<string> = new Set(TEACHING_TOOL_NAMES);

const concept = { type: "string", minLength: 1, maxLength: 80 } as const;
const feedback = {
  type: "string",
  minLength: MIN_FEEDBACK_LENGTH,
  maxLength: QUIZ_EXPLANATION_MAX_LENGTH,
  description:
    "What you tell them about this answer, shown on its card under the verdict: why it was right or wrong, in one or two sentences. The card already says whether it was right, so do not open by repeating that.",
} as const;

/** Offered only to a course tutor. */
export const teachingTools: ConnectorTool[] = [
  {
    name: QUIZ_TOOL,
    description:
      'Ask the learner one graded question on a concept and wait for the answer. diagnostic: before you teach it, to find what they know. practice: once it is taught or they answered a diagnostic on it correctly. Omit `options` for a written answer. With 2-4 `options` (buttons), also give `correct_option` and `explanation`: the card tells the learner at once whether their pick was right and why, and records it. Every card adds a typed answer row and an "Explain this first" option. Held back, with what to do first, until you have written to them about their last answer and explained anything they asked about. Write math as LaTeX: $...$, or $$ on its own lines.',
    inputSchema: {
      type: "object",
      properties: {
        concept,
        purpose: { type: "string", enum: ["diagnostic", "practice"] },
        question: {
          type: "string",
          maxLength: 800,
          description:
            "Only the question they answer. Your reaction to their last answer and any other remarks go in your message before the call.",
        },
        detail: { type: "string", maxLength: 4_000 },
        options: {
          type: "array",
          items: { type: "string", minLength: 1, maxLength: 80 },
          minItems: 2,
          maxItems: 4,
          uniqueItems: true,
        },
        correct_option: {
          type: "string",
          maxLength: 80,
          description: "With options: the one correct option, copied exactly.",
        },
        explanation: {
          type: "string",
          maxLength: QUIZ_EXPLANATION_MAX_LENGTH,
          description: "With options: one or two sentences on why the correct option is right.",
        },
      },
      required: ["concept", "purpose", "question"],
    },
  },
  {
    name: MARK_TAUGHT_TOOL,
    description:
      "Record that you taught a concept in this turn, right after writing the explanation, so practice questions on it can follow.",
    inputSchema: {
      type: "object",
      properties: { concept },
      required: ["concept"],
    },
  },
  {
    name: RECORD_ANSWER_TOOL,
    description:
      "Record how the learner did on one answer about a concept: a written quiz answer, or one in chat or the code editor. A picked quiz option is judged and recorded by its card. Schedules the concept's next review and returns it. correct: right without help. helped: right only after a hint or a shown step. wrong. skipped: they have written nothing since you asked. For an answer to your quiz question, feedback is required unless skipped.",
    inputSchema: {
      type: "object",
      properties: {
        concept,
        result: { type: "string", enum: [...ANSWER_RESULTS] },
        feedback,
        answer: {
          type: "string",
          maxLength: 800,
          description:
            "The answer you judged, as they wrote it, when it is not what they typed on the card (a remark there, then the answer in the chat). The card then shows it under your verdict.",
        },
        misconception: {
          type: "string",
          maxLength: MAX_MISCONCEPTION_LENGTH,
          description:
            "For a wrong or helped answer, the misunderstanding it showed, in a few words.",
        },
      },
      required: ["concept", "result"],
    },
  },
  {
    name: EXPLAIN_FIRST_TOOL,
    description:
      "Call when the learner says they do not know a term, symbol or idea you used, or do not follow. Nothing new can be asked until you have explained it and they have replied; it also answers your open quiz question, if they said this about it.",
    inputSchema: {
      type: "object",
      properties: {
        about: {
          type: "string",
          minLength: 1,
          maxLength: 200,
          description: "The term or idea to explain.",
        },
      },
      required: ["about"],
    },
  },
  {
    name: CORRECT_VERDICT_TOOL,
    description:
      "Correct the recorded result of your latest judged answer on a concept, when the verdict was wrong (for example your answer key was). The card shows the corrected verdict and the review schedule is recomputed.",
    inputSchema: {
      type: "object",
      properties: {
        concept,
        result: { type: "string", enum: ["correct", "helped", "wrong"] },
        feedback,
      },
      required: ["concept", "result", "feedback"],
    },
  },
  {
    name: TEACH_FIRST_TOOL,
    description:
      "Save whether the learner wants each concept taught before any question on it, for all their tutors. While on, diagnostic questions on untaught concepts are refused.",
    inputSchema: {
      type: "object",
      properties: { teach_first: { type: "boolean" } },
      required: ["teach_first"],
    },
  },
];
