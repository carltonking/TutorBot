import { describe, expect, it } from "vitest";
import { conceptKey, MAX_DIAGNOSTIC_PROBES, quizRefusal } from "./teaching-gate.js";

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

  it("refuses any question while an earlier answer is unjudged, naming its concept", () => {
    const refused = quizRefusal({
      ...base,
      purpose: "practice",
      taught: true,
      unrecorded: "Derivatives",
    });
    expect(refused).toContain("Derivatives");
    expect(refused).toContain("record_answer");
  });
});
