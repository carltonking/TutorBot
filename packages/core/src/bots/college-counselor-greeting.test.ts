import { expect, it } from "vitest";
import { collegeCounselorGreeting } from "./college-counselor-greeting.js";

it("greets the learner by first name and introduces the Counselor before asking a question", () => {
  const greeting = collegeCounselorGreeting("Sam Lee");
  expect(greeting.startsWith("Hi Sam, I'm your Counselor.")).toBe(true);
  expect(greeting.trimEnd().endsWith("what classes are you taking this term?")).toBe(true);
});

it("leaves out a name that is missing or an email address", () => {
  expect(collegeCounselorGreeting(null).startsWith("Hi, I'm your Counselor.")).toBe(true);
  expect(collegeCounselorGreeting("sam@example.edu").startsWith("Hi, I'm your Counselor.")).toBe(
    true,
  );
});
