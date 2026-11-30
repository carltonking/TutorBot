import { describe, expect, it } from "vitest";
import {
  conceptKey,
  feedbackMissing,
  lessonGap,
  MAX_DIAGNOSTIC_PROBES,
  quizRefusal,
} from "./teaching-gate.js";

describe("conceptKey", () => {
  it("makes spelling, case and punctuation variants one concept", () => {
    const keys = ["Integration by Parts", "integration-by-parts", "  Integration   by parts! "].map(
      conceptKey,
    );
    expect(new Set(keys)).toEqual(new Set(["integration-by-parts"]));
  });

  it("keeps different concepts apart and drops accents", () => {
    expect(conceptKey("Nested loops")).not.toBe(conceptKey("Loops"));
    expect(conceptKey("Résumé")).toBe("resume");
  });
});

describe("quizRefusal", () => {
  const base = { concept: "Limits", taught: false, probeCount: 0 };

  it("refuses practice before the concept is taught and allows it after", () => {
    expect(quizRefusal({ ...base, purpose: "practice" })).toBe(
      "Teach Limits first: explanation, Example 1, Example 2, then mark_taught.",
    );
    expect(quizRefusal({ ...base, purpose: "practice", taught: true })).toBeUndefined();
  });

  it("allows three diagnostics on a concept and refuses the fourth", () => {
    for (let probeCount = 0; probeCount < MAX_DIAGNOSTIC_PROBES; probeCount++) {
      expect(quizRefusal({ ...base, purpose: "diagnostic", probeCount })).toBeUndefined();
    }
    expect(quizRefusal({ ...base, purpose: "diagnostic", probeCount: MAX_DIAGNOSTIC_PROBES })).toBe(
      "Stop probing Limits: teach it.",
    );
  });
});

describe("lessonGap", () => {
  const explanation =
    "A limit is the value a function approaches as its input nears a point. ".repeat(2);

  it("accepts an explanation followed by both examples, in one message or several", () => {
    const examples = "Example 1: lim x->2 of x+1 = 3\n\nExample 2: lim x->0 of 2x = 0";
    expect(lessonGap([`${explanation}\n${examples}`])).toBeUndefined();
    expect(
      lessonGap([explanation, "Example 1: x+1 at 2 is 3.", "example 2: 2x at 0 is 0."]),
    ).toBeUndefined();
  });

  it("refuses a lesson missing an example or an explanation before them", () => {
    expect(lessonGap([`${explanation}\nExample 1: one worked case.`])).toBeDefined();
    expect(lessonGap([explanation])).toBeDefined();
    expect(lessonGap(["Example 1: a case.\nExample 2: another case."])).toBeDefined();
    expect(lessonGap([])).toBeDefined();
  });
});

describe("feedback before the next question", () => {
  it("refuses a new question right after an answer with nothing said about it", () => {
    expect(feedbackMissing({ lastQuestionAnswered: true, replySoFar: "" })).toBe(true);
    expect(feedbackMissing({ lastQuestionAnswered: true, replySoFar: "Ok." })).toBe(true);
  });

  it("allows it once the reply gives a verdict, or when nothing was answered", () => {
    expect(
      feedbackMissing({
        lastQuestionAnswered: true,
        replySoFar: "Correct: L_2 = 6, since 2(1+3).",
      }),
    ).toBe(false);
    expect(feedbackMissing({ lastQuestionAnswered: false, replySoFar: "" })).toBe(false);
  });
});
