import { expect, it } from "vitest";
import { collegeCounselorGreeting } from "./college-counselor-greeting.js";

it("introduces itself as the learner's academic advisor and asks the learner's name", () => {
  const greeting = collegeCounselorGreeting();
  expect(greeting.startsWith("Hi, I'm your academic advisor here in TutorBot")).toBe(true);
  expect(greeting.trimEnd().endsWith("what's your name?")).toBe(true);
});
