import type { ConnectorTool } from "@rakazo/adapter-kit";
import { QUIZ_EXPLANATION_MAX_LENGTH, TEACHING_TOOL_NAMES } from "@rakazo/contracts";
import { ANSWER_RESULTS, MAX_MISCONCEPTION_LENGTH } from "@rakazo/core";

export const QUIZ_TOOL = "quiz";
export const MARK_TAUGHT_TOOL = "mark_taught";
export const RECORD_ANSWER_TOOL = "record_answer";
export const TEACHING_TOOL_NAME_SET: ReadonlySet<string> = new Set(TEACHING_TOOL_NAMES);

/** Offered only to a course tutor. */
export const teachingTools: ConnectorTool[] = [
  {
    name: QUIZ_TOOL,
    description:
      'Ask the learner one graded question on a concept and wait for the answer. diagnostic: before you teach it, to find what they know (at most 3 per concept). practice: once it is taught or they answered a diagnostic on it correctly. Omit `options` for a written answer. With 2-4 `options` (buttons), also give `correct_option` and `explanation`: the card tells the learner at once whether their pick was right and why, and records it. Every card adds a typed answer row and an "Explain this first" option. Refused until you have replied to their last answer or request (and called record_answer for a written answer). Write math as LaTeX: $...$, or $$ on its own lines.',
    inputSchema: {
      type: "object",
      properties: {
        concept: { type: "string", minLength: 1, maxLength: 80 },
        purpose: { type: "string", enum: ["diagnostic", "practice"] },
        question: { type: "string", maxLength: 800 },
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
    description: "Record that you have taught a concept, so practice questions on it can follow.",
    inputSchema: {
      type: "object",
      properties: { concept: { type: "string", minLength: 1, maxLength: 80 } },
      required: ["concept"],
    },
  },
  {
    name: RECORD_ANSWER_TOOL,
    description:
      "Record how the learner did on one answer about a concept: a written quiz answer, or one in chat or the code editor. A picked quiz option is judged and recorded by its card. Schedules the concept's next review and returns it. correct: right without help. helped: right only after a hint or a shown step. wrong. skipped: they did not answer.",
    inputSchema: {
      type: "object",
      properties: {
        concept: { type: "string", minLength: 1, maxLength: 80 },
        result: { type: "string", enum: [...ANSWER_RESULTS] },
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
];
