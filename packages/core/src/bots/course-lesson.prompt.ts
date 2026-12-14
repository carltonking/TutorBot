/** The first turn of a lesson, which the tutor wrote in its course chat when it opened it. */
export function lessonOpeningPrompt(input: { title: string; goal: string; firstMessage: string }) {
  return [
    `You opened this lesson from the course chat: "${input.title}".`,
    `Goal: ${input.goal}`,
    `What you planned to open with: ${input.firstMessage}`,
    "Set the plan with update_lesson_plan, then start teaching the first step.",
  ].join("\n");
}
