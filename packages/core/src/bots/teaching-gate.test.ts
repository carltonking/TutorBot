import { describe, expect, it } from "vitest";
import {
  asksForExplanation,
  askUserRefusal,
  conceptKey,
  MAX_DIAGNOSTIC_PROBES,
  MAX_DIAGNOSTIC_STREAK,
  quizAnswerKeyError,
  quizRefusal,
  recordAnswerRefusal,
  similarConcept,
} from "./teaching-gate.js";
import { diagnosticLimitRefusal } from "./teaching-gate.prompt.js";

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

describe("similarConcept", () => {
  const existing = [
    { key: "limits", label: "Limits" },
    { key: "integration-by-parts", label: "Integration by parts" },
    { key: "sin", label: "sin" },
  ];

  it("finds the concept a variant spelling renames", () => {
    expect(similarConcept("limit", existing)?.label).toBe("Limits");
    expect(similarConcept("integration-by-part", existing)?.label).toBe("Integration by parts");
  });

  it("leaves distinct and short concepts apart", () => {
    expect(similarConcept("sinh", existing)).toBeUndefined();
    expect(similarConcept("derivatives", existing)).toBeUndefined();
    expect(similarConcept("limits", existing)).toBeUndefined();
  });
});

describe("quizRefusal", () => {
  const base = {
    concept: "Limits",
    debt: {},
    taught: false,
    known: false,
    missed: false,
    probeCount: 0,
    diagnosticStreak: 0,
    teachFirst: false,
  };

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
      diagnosticLimitRefusal("Limits"),
    );
  });

  it("refuses another diagnostic once the learner missed one on the concept", () => {
    expect(quizRefusal({ ...base, purpose: "diagnostic", missed: true })).toContain(
      "missed a question",
    );
  });

  it("refuses diagnostics in a row on any concepts until something is taught", () => {
    expect(
      quizRefusal({ ...base, purpose: "diagnostic", diagnosticStreak: MAX_DIAGNOSTIC_STREAK }),
    ).toContain("Stop probing");
  });

  it("honours a saved wish to be taught first, refusing a diagnostic on an untaught concept", () => {
    expect(quizRefusal({ ...base, purpose: "diagnostic", teachFirst: true })).toContain(
      "taught before any question",
    );
    expect(
      quizRefusal({ ...base, purpose: "practice", teachFirst: true, taught: true }),
    ).toBeUndefined();
  });

  it("refuses a concept renamed by a variant spelling", () => {
    expect(quizRefusal({ ...base, purpose: "diagnostic", similar: "Limit" })).toContain('"Limit"');
  });

  describe("after the last question", () => {
    const practice = { ...base, purpose: "practice" as const, taught: true };
    const latest = { concept: "Derivatives", settled: false };

    it("waits for a result on a question with no answer on its card", () => {
      const asked = { ...latest, state: "asked" as const };
      expect(quizRefusal({ ...practice, debt: { latest: asked } })).toContain("Derivatives");
      expect(
        quizRefusal({ ...practice, debt: { latest: { ...asked, settled: true } } }),
      ).toBeUndefined();
    });

    it("needs nothing more once the card judged a picked option", () => {
      expect(
        quizRefusal({
          ...practice,
          debt: { latest: { ...latest, state: "judged", settled: true } },
        }),
      ).toBeUndefined();
    });

    it("asks the tutor to react in words to an answer before its next question", () => {
      expect(quizRefusal({ ...practice, unanswered: "Chain rule" })).toContain("Chain rule");
    });

    it("waits on a written answer until its verdict is recorded and shown", () => {
      const answered = { ...latest, state: "answered" as const };
      expect(quizRefusal({ ...practice, debt: { latest: answered } })).toContain("record_answer");
      expect(
        quizRefusal({ ...practice, debt: { latest: { ...answered, settled: true } } }),
      ).toBeUndefined();
    });

    it("waits while an explanation is owed, whatever the last question", () => {
      const refused = quizRefusal({ ...practice, debt: { explanation: { about: "a limit" } } });
      expect(refused).toContain("explain a limit");
    });
  });
});

describe("askUserRefusal", () => {
  const owed = { explanation: { about: null } };

  it("refuses any card while something is owed", () => {
    expect(askUserRefusal({ debt: owed, inLesson: false })).toBeDefined();
  });

  it("refuses every card during a lesson, written ones too, and allows setup outside one", () => {
    expect(askUserRefusal({ debt: {}, inLesson: true })).toContain("quiz");
    expect(askUserRefusal({ debt: {}, inLesson: false })).toBeUndefined();
  });
});

describe("recordAnswerRefusal", () => {
  it("lets a question be skipped only while the learner has not answered or written since", () => {
    expect(recordAnswerRefusal({ result: "skipped", answered: true })).toContain("answered");
    expect(recordAnswerRefusal({ result: "skipped", answered: false })).toBeUndefined();
  });

  it("needs feedback long enough to say whether it was right and why", () => {
    expect(recordAnswerRefusal({ result: "wrong", feedback: "No.", answered: true })).toBeDefined();
    const feedback = "Not quite: the power comes down first.";
    expect(recordAnswerRefusal({ result: "wrong", feedback, answered: true })).toBeUndefined();
  });
});

describe("asksForExplanation", () => {
  it("hears a learner who does not know what a term means, in English, Spanish and French", () => {
    for (const answer of [
      "im not familiar with that analogy",
      "I don’t know what a derivative is",
      "what does marginal cost mean?",
      "never heard of the chain rule",
      "Can you explain eigenvalues first?",
      "No sé qué significa la derivada",
      "Je ne sais pas ce que veut dire ce mot",
      "what is redshift?",
      "what's a scale factor?",
      "idk what that is",
      "no clue what that means",
      "not sure what omega means",
      "can u explain",
      "I don't get what you mean by comoving",
      "never learned that",
      "we haven't covered that yet",
      "whats that",
    ]) {
      expect(asksForExplanation(answer), answer).toBe(true);
    }
  });

  it("leaves real attempts, a plain don't know and long answers to the tutor's verdict", () => {
    for (const answer of [
      "I think it is 3x^2 because the power comes down",
      "I don't know",
      "I'd explain it as the slope of the tangent line",
      "Not sure what the answer is, but I'd say 6(2x + 1)^2",
      "what is 6(2x + 1)^2?",
      "idk, maybe the light stretches?",
      "what's left is the inner derivative times the outer one",
      `I am not familiar with this proof style, but ${"here is my attempt. ".repeat(10)}`,
    ]) {
      expect(asksForExplanation(answer), answer).toBe(false);
    }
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
