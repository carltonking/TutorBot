import type { ConnectorTool } from "@rakazo/adapter-kit";
import { TEACHING_TOOL_NAMES } from "@rakazo/contracts";

export const QUIZ_TOOL = "quiz";
export const MARK_TAUGHT_TOOL = "mark_taught";
export const TEACHING_TOOL_NAME_SET: ReadonlySet<string> = new Set(TEACHING_TOOL_NAMES);

/** Offered only to a course tutor. */
export const teachingTools: ConnectorTool[] = [
  {
    name: QUIZ_TOOL,
    description:
      "Ask the learner one graded question on a concept and wait. practice needs the concept taught; diagnostic probes what they know, at most 3 per concept. `options` (2-4) shows buttons; omit them for a written answer. A typed \"Something else\" row is always added; never add your own. Write math as LaTeX: $...$, or $$ on its own lines.",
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
      },
      required: ["concept", "purpose", "question"],
    },
  },
  {
    name: MARK_TAUGHT_TOOL,
    description:
      "Record a concept as taught, after your messages gave its explanation, Example 1 and Example 2. Refused until they are in this chat.",
    inputSchema: {
      type: "object",
      properties: { concept: { type: "string", minLength: 1, maxLength: 80 } },
      required: ["concept"],
    },
  },
];
