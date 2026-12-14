import type { LessonPlan } from "@rakazo/contracts";
import { hasCourseTutorInstructions } from "./course-tutor.prompt.js";

/** Where lesson details go, so the next lesson starts from what earlier ones learned. */
const LESSON_MEMORY_GUIDANCE = `With remember, keep for this course what any later lesson would otherwise have to ask again (goals, exam dates, weak spots, decisions the learner made), one fact per line, saved in the turn you learn it. A lesson's own progress stays in its plan, not in memory.`;

/** Added to a course tutor's instructions in its course chat. */
export const COURSE_CHAT_LESSON_GUIDANCE = `Lessons. This course chat is for quick questions, logistics, setup and the class itself: answer those here. When the learner wants to be taught something that takes more than a few exchanges (a lesson, a unit, an assignment, exam prep), call open_lesson instead of teaching here, or offer to when they may not want one. It starts a lesson beside this chat where you begin teaching at once. Give it a short title, the goal, and a first message with everything the lesson needs from this chat, since the lesson does not see it. When a lesson on the same goal may already be open, check with lesson_status and call open_lesson with its exact title to send them back to it. When they ask how their lessons are going, call lesson_status and give one line for each. ${LESSON_MEMORY_GUIDANCE}`;

/** Added to a course tutor's instructions in one of its lessons. */
export const COURSE_LESSON_GUIDANCE = `Lessons. This chat is one lesson, named in the <lesson> note with its plan. Teach only its topic here, with your usual method, and send setup, logistics and other topics back to the course chat. Start by setting the plan with update_lesson_plan, and send the whole list again whenever a step is done or the plan changes, keeping it short and in order. When the goal is met, or the learner wants to stop, call finish_lesson with a short summary for the course chat: what they can now do, what is still shaky, and what to review next. ${LESSON_MEMORY_GUIDANCE}`;

/** A course tutor's instructions with the guidance for where this run is: its course chat or a lesson. */
export function withLessonGuidance(instructions: string, chat: "course" | "lesson" | undefined) {
  if (!chat || !hasCourseTutorInstructions(instructions)) return instructions;
  const guidance = chat === "lesson" ? COURSE_LESSON_GUIDANCE : COURSE_CHAT_LESSON_GUIDANCE;
  if (instructions.includes(guidance)) return instructions;
  return `${instructions.trimEnd()}\n\n${guidance}`;
}

/** The first turn of a lesson, which the tutor wrote in its course chat when it opened it. */
export function lessonOpeningPrompt(input: { title: string; goal: string; firstMessage: string }) {
  return [
    `You opened this lesson from the course chat: "${input.title}".`,
    `Goal: ${input.goal}`,
    `What you planned to open with: ${input.firstMessage}`,
    "Set the plan with update_lesson_plan, then start teaching the first step.",
  ].join("\n");
}

/** The lesson this turn is in, for the turn's context. Its title is the learner's or the tutor's. */
export function formatLessonNote(input: { title: string; plan: LessonPlan }): string {
  const steps = input.plan.steps.map(
    (step, index) => `${index + 1}. [${step.status}] ${step.text}`,
  );
  return [
    "<lesson>",
    `Title: ${input.title.replace(/[<>]/g, "")}`,
    steps.length ? "Plan:" : "No plan yet.",
    ...steps.map((line) => line.replace(/[<>]/g, "")),
    "</lesson>",
  ].join("\n");
}
