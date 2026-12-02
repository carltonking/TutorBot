import { expect, it } from "vitest";
import { collegeCounselorGreeting } from "./college-counselor-greeting.js";

it("greets the learner by the first word of their account name and asks their school", () => {
  const greeting = collegeCounselorGreeting("Ada Lovelace");
  expect(greeting.startsWith("Hi Ada! I'm Counselor, your personal Academic Advisor.")).toBe(true);
  expect(greeting.endsWith("What school do you go to?")).toBe(true);
});

it.each([
  ["no name", null],
  ["an email for a name", "ada@example.com"],
])("greets without a name when the account has %s", (_, name) => {
  expect(collegeCounselorGreeting(name).startsWith("Hi! I'm Counselor,")).toBe(true);
});
