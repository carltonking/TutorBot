import type { ConnectorTool } from "@rakazo/adapter-kit";
import {
  LESSON_PLAN_MAX_STEPS,
  LESSON_STEP_MAX_LENGTH,
  LESSON_TITLE_MAX_LENGTH,
  LESSON_TITLE_MIN_LENGTH,
  MAX_OPEN_LESSONS,
} from "@rakazo/contracts";

export const OPEN_LESSON_TOOL = "open_lesson";
export const LESSON_STATUS_TOOL = "lesson_status";
export const UPDATE_LESSON_PLAN_TOOL = "update_lesson_plan";
export const FINISH_LESSON_TOOL = "finish_lesson";

export const LESSON_GOAL_MAX_LENGTH = 500;
export const LESSON_FIRST_MESSAGE_MAX_LENGTH = 2_000;
export const LESSON_SUMMARY_MAX_LENGTH = 600;

/** Offered to a course tutor in its course chat. */
export const courseChatLessonTools: ConnectorTool[] = [
  {
    name: OPEN_LESSON_TOOL,
    description: `Start a lesson: a chat of its own beside this one for real teaching of one lesson, unit, assignment or exam prep, where you teach at once. An open lesson with the same title is reused instead. At most ${MAX_OPEN_LESSONS} are open per course. A link to it appears here; tell the learner in one short line and do not start teaching here.`,
    inputSchema: {
      type: "object",
      properties: {
        title: {
          type: "string",
          minLength: LESSON_TITLE_MIN_LENGTH,
          maxLength: LESSON_TITLE_MAX_LENGTH,
          description: "Short and specific, as the learner would name it.",
        },
        goal: {
          type: "string",
          minLength: 1,
          maxLength: LESSON_GOAL_MAX_LENGTH,
          description: "What the learner should be able to do when the lesson is done.",
        },
        first_message: {
          type: "string",
          minLength: 1,
          maxLength: LESSON_FIRST_MESSAGE_MAX_LENGTH,
          description:
            "What you will open the lesson with: what the learner asked for, what you know of their level and deadline, and the first step. The lesson does not see this chat.",
        },
      },
      required: ["title", "goal", "first_message"],
    },
  },
  {
    name: LESSON_STATUS_TOOL,
    description: "The course's open lessons: each one's title, state and plan progress.",
    inputSchema: { type: "object", properties: {} },
    readOnly: true,
  },
];

/** Offered to a course tutor in one of its lessons. */
export const lessonThreadTools: ConnectorTool[] = [
  {
    name: UPDATE_LESSON_PLAN_TOOL,
    description:
      "Replace this lesson's plan, shown to the learner at the top of the lesson. Send the whole list each time, in order, with each step done, doing or todo.",
    inputSchema: {
      type: "object",
      properties: {
        steps: {
          type: "array",
          minItems: 1,
          maxItems: LESSON_PLAN_MAX_STEPS,
          items: {
            type: "object",
            properties: {
              text: { type: "string", minLength: 1, maxLength: LESSON_STEP_MAX_LENGTH },
              status: { type: "string", enum: ["done", "doing", "todo"] },
            },
            required: ["text", "status"],
          },
        },
      },
      required: ["steps"],
    },
  },
  {
    name: FINISH_LESSON_TOOL,
    description:
      "Finish this lesson once its goal is met or the learner ends it. The summary is posted in the course chat. Refused while a verdict or an explanation is still owed here.",
    inputSchema: {
      type: "object",
      properties: {
        summary: {
          type: "string",
          minLength: 1,
          maxLength: LESSON_SUMMARY_MAX_LENGTH,
          description:
            "Addressed to the learner: what they can now do, what is still shaky, and what to review next.",
        },
      },
      required: ["summary"],
    },
  },
];
