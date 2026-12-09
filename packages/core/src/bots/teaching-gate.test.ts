import { describe, expect, it } from "vitest";
import {
  conceptKey,
  MAX_DIAGNOSTIC_PROBES,
  quizAnswerKeyError,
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
  const base = { concept: "Limits", taught: false, known: false, probeCount: 0 };

  it("refuses practice on a concept neither taught nor shown known", () => {
    expect(quizRefusal({ ...base, purpose: "practice" })).toContain("Practice on Limits");
  });

  it("allows practice once the concept is taught or a diagnostic on it was right", () => {
    expect(quizRefusal({ ...base, purpose: "practice", taught: true })).toBeUndefined();
    expect(quizRefusal({ ...base, purpose: "practice", known: true })).toBeUndefined();
  });

  it("allows three diagnostics on a concept and refuses the fourth", () => {
    for (let probeCount = 0; probeCount < MAX_DIAGNOSTIC_PROBES; probeCount++) {
      expect(quizRefusal({ ...base, purpose: "diagnostic", probeCount })).toBeUndefined();
    }
    expect(quizRefusal({ ...base, purpose: "diagnostic", probeCount: MAX_DIAGNOSTIC_PROBES })).toBe(
      "Stop probing Limits: teach it.",
    );
  });

  describe("after the last question", () => {
    const practice = { ...base, purpose: "practice" as const, taught: true };
    const latest = { concept: "Derivatives", recorded: false, repliedSince: false };

    it("waits for a result on a question with no answer on its card", () => {
      const refused = quizRefusal({ ...practice, latest: { ...latest, state: "asked" } });
      expect(refused).toContain("Derivatives");
      expect(
        quizRefusal({ ...practice, latest: { ...latest, state: "asked", recorded: true } }),
      ).toBeUndefined();
    });

    it("needs no reply once the card judged a picked option", () => {
      expect(quizRefusal({ ...practice, latest: { ...latest, state: "judged" } })).toBeUndefined();
    });

    it("waits on a written answer until the tutor both records it and replies where it shows", () => {
      const answered = { ...latest, state: "answered" as const };
      expect(quizRefusal({ ...practice, latest: { ...answered, recorded: true } })).toBeDefined();
      expect(
        quizRefusal({ ...practice, latest: { ...answered, repliedSince: true } }),
      ).toBeDefined();
      expect(
        quizRefusal({ ...practice, latest: { ...answered, recorded: true, repliedSince: true } }),
      ).toBeUndefined();
    });

    it("owes an explanation, not a result, when asked to explain first", () => {
      const explain = { ...latest, state: "explain" as const };
      expect(quizRefusal({ ...practice, latest: explain })).toContain("explain");
      expect(
        quizRefusal({ ...practice, latest: { ...explain, repliedSince: true } }),
      ).toBeUndefined();
    });
  });
});

describe("quizAnswerKeyError", () => {
  const options = ["Two", "Four"];
  const explanation = "Two plus two is four.";

  it("accepts a written question with no key, and a choice with one option named and explained", () => {
    expect(quizAnswerKeyError({})).toBeUndefined();
    expect(quizAnswerKeyError({ options, correctOption: "Four", explanation })).toBeUndefined();
  });

  it("refuses a correct option that is missing or not one of the options", () => {
    expect(quizAnswerKeyError({ options, explanation })).toBeDefined();
    expect(quizAnswerKeyError({ options, correctOption: "Five", explanation })).toBeDefined();
  });

  it("refuses a correct option matching two options", () => {
    expect(
      quizAnswerKeyError({ options: ["Four", " Four"], correctOption: "Four", explanation }),
    ).toBeDefined();
  });

  it("refuses a choice without an explanation, or with one too long for the card", () => {
    expect(quizAnswerKeyError({ options, correctOption: "Four" })).toBeDefined();
    expect(
      quizAnswerKeyError({ options, correctOption: "Four", explanation: "x".repeat(401) }),
    ).toBeDefined();
  });

  it("refuses a correct option on a written question", () => {
    expect(quizAnswerKeyError({ correctOption: "Four" })).toBeDefined();
  });
});
