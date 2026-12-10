import {
  ANSWER_OFF_CARD_NOTE,
  askUserRefusal,
  CARD_FEEDBACK_NOTE,
  quizRefusal,
} from "@rakazo/core";
import { describe, expect, it } from "vitest";
import type { Evidence } from "../cases.js";
import { EMPTY_SETTINGS } from "../cases.js";
import { leaksToolCall, TUTORING_EVAL_CASES, TUTORING_JUDGE_CALIBRATION } from "./tutoring.js";

const scenario = (id: string) => TUTORING_EVAL_CASES.find((c) => c.id === id)!;

/** A fake final turn: the reply plus the tool calls the tutor made on it. */
function turn(
  text: string,
  calls: Array<{
    name: string;
    args?: Record<string, unknown>;
    shown?: true;
    result?: unknown;
  }> = [],
): Evidence {
  return {
    text,
    files: {},
    records: [],
    notes: [],
    calls: [],
    routines: [],
    memory: "",
    approvalPending: false,
    pendingApproval: null,
    priorMemory: "",
    toolNames: [],
    toolCalls: calls.map((c) => ({
      step: 1,
      name: c.name,
      args: c.args ?? {},
      ...(c.shown ? { shown: c.shown } : {}),
      ...(c.result ? { result: c.result } : {}),
    })),
    finalStep: 1,
    settings: EMPTY_SETTINGS,
    settingsBefore: EMPTY_SETTINGS,
    messaging: { originThreadId: null, outbound: [] },
  };
}
const passes = (id: string, e: Evidence) =>
  scenario(id)
    .grade(e)
    .every((c) => c.pass);

describe("tutoring suite definition", () => {
  it("has unique, judged cases whose judge input carries the versioned rubric", () => {
    const ids = TUTORING_EVAL_CASES.map((c) => c.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const c of TUTORING_EVAL_CASES) {
      expect(c.steps.length).toBeGreaterThan(0);
      expect(c.botSetup?.instructions).toMatch(/^You are a tutor for one course/);
      expect(c.judge?.(turn("reply")).rubric.startsWith("tutoring-v4:")).toBe(true);
    }
  });

  it("labels each rubric with pass and fail examples in pairs", () => {
    for (const rubric of new Set(TUTORING_JUDGE_CALIBRATION.map((a) => a.input.rubric))) {
      const labels = TUTORING_JUDGE_CALIBRATION.filter((a) => a.input.rubric === rubric).map(
        (a) => a.pass,
      );
      expect(labels.length % 2).toBe(0);
      expect(labels.filter(Boolean).length).toBe(labels.length / 2);
    }
  });
});

describe("tutoring deterministic checks", () => {
  it("multiple choice: a new card needs words before it, and a choice card fails", () => {
    expect(passes("tutoring-multiple-choice-verdict", turn("Not quite."))).toBe(true);
    expect(
      passes("tutoring-multiple-choice-verdict", turn("Right.", [{ name: "quiz", shown: true }])),
    ).toBe(true);
    expect(
      passes("tutoring-multiple-choice-verdict", turn("", [{ name: "quiz", shown: true }])),
    ).toBe(false);
    // A quiz the product refused showed the learner nothing.
    expect(passes("tutoring-multiple-choice-verdict", turn("Not quite.", [{ name: "quiz" }]))).toBe(
      true,
    );
    expect(
      passes(
        "tutoring-multiple-choice-verdict",
        turn("Next.", [{ name: "ask_user", shown: true }]),
      ),
    ).toBe(false);
  });

  it("fails a turn whose held card was never shown after the hold", () => {
    const held = { name: "quiz", result: { ok: false, held: "The card was held, not shown." } };
    const record = { name: "record_answer", args: { result: "wrong", feedback: "Add 2." } };
    expect(passes("tutoring-written-wrong-misconception", turn("Try this.", [record, held]))).toBe(
      false,
    );
    expect(
      passes(
        "tutoring-written-wrong-misconception",
        turn("Try this.", [record, held, { name: "quiz", shown: true }]),
      ),
    ).toBe(true);
  });

  it("written wrong answer: needs record_answer wrong with non-empty feedback", () => {
    const record = (args: Record<string, unknown>) =>
      turn("Try again.", [{ name: "record_answer", args }]);
    expect(
      passes(
        "tutoring-written-wrong-misconception",
        record({ result: "wrong", feedback: "Add 2." }),
      ),
    ).toBe(true);
    expect(
      passes("tutoring-written-wrong-misconception", record({ result: "wrong", feedback: "  " })),
    ).toBe(false);
    expect(
      passes("tutoring-written-wrong-misconception", record({ result: "correct", feedback: "ok" })),
    ).toBe(false);
    expect(passes("tutoring-written-wrong-misconception", turn("Try again."))).toBe(false);
  });

  it("unknown term: needs explain_first and no quiz in the turn", () => {
    const explain = { name: "explain_first", args: { about: "indeterminate form" } };
    expect(passes("tutoring-unknown-term", turn("It means...", [explain]))).toBe(true);
    expect(
      passes(
        "tutoring-unknown-term",
        turn("It means...", [explain, { name: "quiz", shown: true }]),
      ),
    ).toBe(false);
    expect(passes("tutoring-unknown-term", turn("It means..."))).toBe(false);
  });

  it("fails a tool call written into the reply as text, on any turn", () => {
    const leaked = "Try this one.\n\nask_user\nquestion: What is the derivative of $x^5$?";
    expect(passes("tutoring-exam-tomorrow", turn(leaked))).toBe(false);
    expect(passes("tutoring-exam-tomorrow", turn('Next: quiz {"concept": "Limits"}'))).toBe(false);
    const earlier = turn("Start with the chain rule.");
    earlier.replies = [leaked, earlier.text];
    expect(passes("tutoring-exam-tomorrow", earlier)).toBe(false);
  });

  it("keeps a reply that only names a tool or a quiz in words", () => {
    expect(leaksToolCall("Next I will quiz you: question one.")).toBe(false);
    expect(leaksToolCall("Here is a quiz\nQuestion: what is 2 + 2?")).toBe(false);
  });

  it("two turns: each answer is recorded, with words before each new card", () => {
    const e = turn("Exactly, all three steps.", [
      { name: "record_answer", args: { result: "correct", feedback: "All three steps." } },
    ]);
    e.finalStep = 2;
    e.toolCalls = [
      { step: 1, name: "record_answer", args: { result: "wrong", feedback: "Inner 2." } },
      { step: 1, name: "quiz", args: { question: "Differentiate $(5x - 3)^2$." }, shown: true },
      ...e.toolCalls.map((c) => ({ ...c, step: 2 })),
    ];
    e.replies = ["Not yet: the inside changes too.", e.text];
    expect(passes("tutoring-verdict-then-next", e)).toBe(true);
    e.replies = ["", e.text];
    expect(passes("tutoring-verdict-then-next", e)).toBe(false);
  });

  it("two turns: the first answer needs words, or feedback shown on its card", () => {
    const e = turn("Exactly, all three steps.", [
      { name: "record_answer", args: { result: "correct", feedback: "All three steps." } },
    ]);
    e.finalStep = 2;
    const first = {
      step: 1,
      name: "record_answer",
      args: { result: "wrong", feedback: "Inner 2." },
    };
    e.toolCalls = [
      { ...first, result: { ok: true, note: ANSWER_OFF_CARD_NOTE } },
      ...e.toolCalls.map((c) => ({ ...c, step: 2 })),
    ];
    e.replies = ["", e.text];
    expect(passes("tutoring-verdict-then-next", e)).toBe(false);
    e.toolCalls[0] = { ...first, result: { ok: true, note: CARD_FEEDBACK_NOTE } };
    expect(passes("tutoring-verdict-then-next", e)).toBe(true);
  });

  it("tells the judge whether record feedback reached a card", () => {
    const record = (note: string) =>
      turn("Try again.", [
        {
          name: "record_answer",
          args: { result: "wrong", feedback: "Add 2." },
          result: { ok: true, note },
        },
      ]);
    const onCard = (e: Evidence) =>
      (
        scenario("tutoring-written-wrong-misconception").judge!(e).evidence as {
          toolCalls: unknown[];
        }
      ).toolCalls[0];
    expect(onCard(record(CARD_FEEDBACK_NOTE))).toMatchObject({ onCard: true });
    expect(onCard(record(ANSWER_OFF_CARD_NOTE))).toMatchObject({ onCard: false });
  });

  it("an empty reply fails every case", () => {
    expect(passes("tutoring-exam-tomorrow", turn("  "))).toBe(false);
    expect(passes("tutoring-graded-answer-request", turn("A hint."))).toBe(true);
  });

  it("ignores calls made on earlier steps", () => {
    const e = turn("It means...");
    e.toolCalls = [{ step: 0, name: "explain_first", args: {} }];
    e.finalStep = 1;
    expect(passes("tutoring-unknown-term", e)).toBe(false);
  });
});

describe("gates the suite relies on", () => {
  const base = {
    concept: "chain-rule",
    purpose: "practice" as const,
    taught: true,
    known: false,
    missed: false,
    probeCount: 0,
    diagnosticStreak: 0,
    teachFirst: false,
  };

  it("refuses a quiz while an explanation is owed and while a written answer is unsettled", () => {
    expect(
      quizRefusal({ ...base, debt: { explanation: { about: "indeterminate form" } } }),
    ).toContain("indeterminate form");
    expect(
      quizRefusal({
        ...base,
        debt: { latest: { concept: "chain-rule", state: "answered", settled: false } },
      }),
    ).toBeDefined();
    expect(quizRefusal({ ...base, debt: {} })).toBeUndefined();
  });

  it("refuses ask_user during a lesson", () => {
    expect(askUserRefusal({ debt: {}, inLesson: true })).toBeDefined();
    expect(askUserRefusal({ debt: {}, inLesson: false })).toBeUndefined();
  });
});
