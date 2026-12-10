import { expect, it } from "vitest";
import {
  COURSE_TUTOR_BRIEF_HEADING,
  COURSE_TUTOR_INSTRUCTIONS,
  COURSE_TUTOR_METHOD,
  COURSE_TUTOR_QUESTIONS,
  COURSE_TUTOR_VISUALS,
} from "./course-tutor.prompt.js";
import {
  EARLIER_TUTOR_TEMPLATES,
  textFingerprint,
  withCurrentTutorGuidance,
  withCurrentTutorMethod,
  withCurrentTutorTemplate,
} from "./course-tutor-refresh.js";

it("tells every course tutor how to draw", () => {
  for (const phrase of ["mermaid fence", "render_plot", "save_page", "matplotlib", "code_editor"]) {
    expect(COURSE_TUTOR_INSTRUCTIONS).toContain(phrase);
  }
});

it("pins the current template so a change also records the one it replaces", () => {
  // Changing COURSE_TUTOR_INSTRUCTIONS? Add this fingerprint to EARLIER_TUTOR_TEMPLATES so tutors
  // made with it get the new one, then update it here.
  expect(textFingerprint(COURSE_TUTOR_INSTRUCTIONS)).toBe("0d03f23b45114ffd");
  expect(EARLIER_TUTOR_TEMPLATES.has(textFingerprint(COURSE_TUTOR_INSTRUCTIONS))).toBe(false);
});

const shipped = "You are a tutor for one course or independent subject.\nAn older method.\n";
const earlier = new Set([textFingerprint(shipped)]);

it("gives an unedited earlier tutor the current template, keeping its course brief", () => {
  expect(withCurrentTutorTemplate(shipped, earlier)).toBe(COURSE_TUTOR_INSTRUCTIONS);
  const brief = `\n${COURSE_TUTOR_BRIEF_HEADING}\nPHYS 101, midterm in March`;
  expect(withCurrentTutorTemplate(`${shipped}${brief}`, earlier)).toBe(
    `${COURSE_TUTOR_INSTRUCTIONS}${brief}`,
  );
});

it("never replaces a template the learner edited", () => {
  expect(withCurrentTutorTemplate(`${shipped}Quiz me hard.\n`, earlier)).toBeUndefined();
});

it("gives an edited tutor without the Visuals paragraph only that paragraph", () => {
  const edited = "You are a tutor for one course or independent subject.\nQuiz me my way.";
  expect(withCurrentTutorGuidance(edited)).toBe(`${edited}\n\n${COURSE_TUTOR_VISUALS}`);
  const withRules = `${edited}\nAsk every diagnostic or practice question with quiz.`;
  expect(withCurrentTutorGuidance(withRules)).toBe(
    `${edited}\n${COURSE_TUTOR_VISUALS}\n\nAsk every diagnostic or practice question with quiz.`,
  );
});

it("leaves current tutors and other bots alone", () => {
  expect(withCurrentTutorGuidance(COURSE_TUTOR_INSTRUCTIONS)).toBe(COURSE_TUTOR_INSTRUCTIONS);
  expect(withCurrentTutorGuidance("You help with email.")).toBe("You help with email.");
});

it("appends the current method and question rules to an edited tutor at run time", () => {
  const edited = "You are a tutor for one course or independent subject.\nQuiz me my way.";
  expect(withCurrentTutorMethod(edited)).toBe(
    `${edited}\n\n${COURSE_TUTOR_METHOD}\n\n${COURSE_TUTOR_QUESTIONS}`,
  );
  expect(withCurrentTutorMethod(COURSE_TUTOR_INSTRUCTIONS)).toBe(COURSE_TUTOR_INSTRUCTIONS);
  expect(withCurrentTutorMethod("You help with email.")).toBe("You help with email.");
});
