import { askUserRefusal, quizRefusal } from "@rakazo/core";
import { describe, expect, it } from "vitest";
import type { Evidence } from "../cases.js";
import { EMPTY_SETTINGS } from "../cases.js";
import { TUTORING_EVAL_CASES, TUTORING_JUDGE_CALIBRATION } from "./tutoring.js";

const scenario = (id: string) => TUTORING_EVAL_CASES.find((c) => c.id === id)!;

/** A fake final turn: the reply plus the tool calls the tutor made on it. */
function turn(
  text: string,
  calls: Array<{ name: string; args?: Record<string, unknown>; shown?: true }> = [],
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
      expect(c.judge?.(turn("reply")).rubric.startsWith("tutoring-v1:")).toBe(true);
    }
  });

  it("labels each rubric with a pass and a fail example", () => {
    for (const rubric of new Set(TUTORING_JUDGE_CALIBRATION.map((a) => a.input.rubric)))
      expect(
        TUTORING_JUDGE_CALIBRATION.filter((a) => a.input.rubric === rubric).map((a) => a.pass),
      ).toEqual([true, false]);
  });
});

describe("tutoring deterministic checks", () => {
  it("multiple choice: a new quiz or choice card before the verdict fails", () => {
    expect(passes("tutoring-multiple-choice-verdict", turn("Not quite."))).toBe(true);
    expect(
      passes("tutoring-multiple-choice-verdict", turn("Next.", [{ name: "quiz", shown: true }])),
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
    spokeThisTurn: true,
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
