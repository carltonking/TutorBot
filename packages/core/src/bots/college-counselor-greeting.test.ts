import { expect, it } from "vitest";
import { collegeCounselorGreeting } from "./college-counselor-greeting.js";

it("introduces the Counselor as the learner's advisor and asks their name", () => {
  const greeting = collegeCounselorGreeting();
  expect(greeting.startsWith("Hi! I'm Counselor, your personal Academic Advisor.")).toBe(true);
  expect(greeting.endsWith("To start, what's your name?")).toBe(true);
});
