import { expect, it } from "vitest";
import { quizVerdictFeedback } from "./quiz-verdict.js";

it("drops an opening that repeats the verdict's title", () => {
  expect(
    quizVerdictFeedback({
      correct: true,
      explanation: "Correct: the factor is $\\sqrt{2} \\approx 1.4$, bigger than 1.",
    }),
  ).toBe("The factor is $\\sqrt{2} \\approx 1.4$, bigger than 1.");
  expect(quizVerdictFeedback({ correct: true, explanation: "Right! Space grew 5 times." })).toBe(
    "Space grew 5 times.",
  );
  expect(
    quizVerdictFeedback({
      correct: false,
      explanation: "Not quite: $4L$ means four times as luminous, not twice.",
    }),
  ).toBe("$4L$ means four times as luminous, not twice.");
  expect(quizVerdictFeedback({ correct: false, explanation: "incorrect. the sign flips." })).toBe(
    "The sign flips.",
  );
  expect(quizVerdictFeedback({ correct: false, explanation: "Wrong." })).toBe("");
});

it("keeps feedback that only starts with a similar word", () => {
  for (const explanation of [
    "Correct units matter here: meters, not seconds.",
    "Right triangles have one 90° angle.",
    "Wrong sign in the second step.",
  ]) {
    expect(quizVerdictFeedback({ correct: !explanation.startsWith("Wrong"), explanation })).toBe(
      explanation,
    );
  }
});

it("keeps an opening that disagrees with the verdict, and a corrected verdict's feedback", () => {
  expect(quizVerdictFeedback({ correct: false, explanation: "Correct idea, wrong sign." })).toBe(
    "Correct idea, wrong sign.",
  );
  expect(
    quizVerdictFeedback({
      correct: true,
      corrected: true,
      explanation: "Correct: the key was wrong.",
    }),
  ).toBe("Correct: the key was wrong.");
});
