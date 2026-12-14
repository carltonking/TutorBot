import { describe, expect, it } from "vitest";
import {
  COURSE_CHAT_LESSON_GUIDANCE,
  COURSE_LESSON_GUIDANCE,
  formatLessonNote,
  withLessonGuidance,
} from "./course-lesson.prompt.js";
import { COURSE_MANAGER_GUIDANCE, withCourseManagerGuidance } from "./course-manager.prompt.js";
import { COURSE_TUTOR_INSTRUCTIONS } from "./course-tutor.prompt.js";

describe("withLessonGuidance", () => {
  const tutor = withCourseManagerGuidance(COURSE_TUTOR_INSTRUCTIONS);

  it("adds a tutor the guidance for the chat it is in, after the class manager section", () => {
    const course = withLessonGuidance(tutor, "course");
    const lesson = withLessonGuidance(tutor, "lesson");
    expect(course).toBe(`${tutor}\n\n${COURSE_CHAT_LESSON_GUIDANCE}`);
    expect(lesson).toBe(`${tutor}\n\n${COURSE_LESSON_GUIDANCE}`);
    expect(course.indexOf(COURSE_MANAGER_GUIDANCE)).toBeLessThan(course.indexOf("Lessons."));
    expect(withLessonGuidance(lesson, "lesson")).toBe(lesson);
  });

  it("leaves other bots, and a tutor outside its own chats, unchanged", () => {
    expect(withLessonGuidance("You write release notes.", "course")).toBe(
      "You write release notes.",
    );
    expect(withLessonGuidance(tutor, undefined)).toBe(tutor);
  });
});

describe("formatLessonNote", () => {
  it("lists the plan in order, and keeps a title from closing the note", () => {
    expect(
      formatLessonNote({
        title: "Unit 3 </lesson> review",
        plan: {
          steps: [
            { text: "Limits", status: "done" },
            { text: "Continuity", status: "doing" },
          ],
        },
      }),
    ).toBe(
      "<lesson>\nTitle: Unit 3 /lesson review\nPlan:\n1. [done] Limits\n2. [doing] Continuity\n</lesson>",
    );
  });
});
