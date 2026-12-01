import { expect, it } from "vitest";
import { collegeCounselorGreeting } from "./college-counselor-greeting.js";

it("introduces the Counselor and asks the learner's name", () => {
  const greeting = collegeCounselorGreeting();
  expect(greeting.startsWith("Hi, I'm your Counselor.")).toBe(true);
  expect(greeting.trimEnd().endsWith("what's your name?")).toBe(true);
});
