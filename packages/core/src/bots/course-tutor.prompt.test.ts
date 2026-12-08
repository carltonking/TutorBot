import { expect, it } from "vitest";
import {
  COURSE_TUTOR_INSTRUCTIONS,
  COURSE_TUTOR_VISUALS,
  withCurrentTutorGuidance,
} from "./course-tutor.prompt.js";

it("tells every course tutor how to draw", () => {
  for (const phrase of ["mermaid fence", "render_plot", "save_page", "matplotlib", "code_editor"]) {
    expect(COURSE_TUTOR_INSTRUCTIONS).toContain(phrase);
  }
});

it("gives a tutor made before the Visuals paragraph the same instructions as a new one", () => {
  // The instructions as they were before the paragraph was added.
  const before = COURSE_TUTOR_INSTRUCTIONS.replace(`\n${COURSE_TUTOR_VISUALS}\n`, "");
  expect(before).not.toContain(COURSE_TUTOR_VISUALS);
  expect(withCurrentTutorGuidance(before)).toBe(COURSE_TUTOR_INSTRUCTIONS);
  // A briefed tutor keeps its brief after the rules.
  const briefed = `${before}\nCourse brief from the learner's advisor:\nPODS II`;
  expect(withCurrentTutorGuidance(briefed)).toBe(
    `${COURSE_TUTOR_INSTRUCTIONS}\nCourse brief from the learner's advisor:\nPODS II`,
  );
});

it("leaves current tutors and other bots alone, and appends when the quiz rules were rewritten", () => {
  expect(withCurrentTutorGuidance(COURSE_TUTOR_INSTRUCTIONS)).toBe(COURSE_TUTOR_INSTRUCTIONS);
  expect(withCurrentTutorGuidance("You help with email.")).toBe("You help with email.");
  const rewritten = "You are a tutor for one course or independent subject.\nQuiz me my way.";
  expect(withCurrentTutorGuidance(rewritten)).toBe(`${rewritten}\n\n${COURSE_TUTOR_VISUALS}`);
});
