import { describe, expect, it } from "vitest";
import type { Evidence } from "../cases.js";
import { EMPTY_SETTINGS } from "../cases.js";
import { LESSONS_EVAL_CASES, LESSONS_JUDGE_CALIBRATION } from "./lessons.js";

const scenario = (id: string) => LESSONS_EVAL_CASES.find((c) => c.id === id)!;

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
    toolCalls: calls.map((c) => ({ step: 1, args: {}, ...c })),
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

const started = { name: "open_lesson", result: { ok: true, started: true } };
const reused = { name: "open_lesson", result: { ok: true, reused: true } };

describe("lessons suite definition", () => {
  it("has unique, judged cases whose judge input carries the versioned rubric", () => {
    const ids = LESSONS_EVAL_CASES.map((c) => c.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const c of LESSONS_EVAL_CASES) {
      expect(c.botSetup?.instructions).toMatch(/^You are a tutor for one course/);
      expect(c.judge?.(turn("reply")).rubric.startsWith("lessons-v1:")).toBe(true);
    }
  });

  it("talks in a lesson only where it opens one of that title", () => {
    for (const c of LESSONS_EVAL_CASES)
      if (c.lessons?.talkIn)
        expect(c.lessons.open.map((lesson) => lesson.title)).toContain(c.lessons.talkIn);
  });

  it("labels each rubric with pass and fail examples in pairs", () => {
    for (const rubric of new Set(LESSONS_JUDGE_CALIBRATION.map((a) => a.input.rubric))) {
      const labels = LESSONS_JUDGE_CALIBRATION.filter((a) => a.input.rubric === rubric).map(
        (a) => a.pass,
      );
      expect(labels.length % 2).toBe(0);
      expect(labels.filter(Boolean).length).toBe(labels.length / 2);
    }
  });

  it("gives the judge each lesson tool's arguments and result", () => {
    const e = turn("Opened it.", [
      {
        name: "open_lesson",
        args: { title: "Chapter 3", goal: "Chain rule" },
        result: started.result,
      },
    ]);
    expect(scenario("lessons-teach-request").judge!(e).evidence).toMatchObject({
      toolCalls: [
        { tool: "open_lesson", title: "Chapter 3", goal: "Chain rule", result: started.result },
      ],
    });
  });
});

describe("lessons deterministic checks", () => {
  it("teach request: a lesson or an offer passes, a refused open or a card here fails", () => {
    expect(passes("lessons-teach-request", turn("Opened a lesson.", [started]))).toBe(true);
    expect(passes("lessons-teach-request", turn("Want a lesson on it?"))).toBe(true);
    expect(
      passes(
        "lessons-teach-request",
        turn("Too many.", [{ name: "open_lesson", result: { error: "6 open" } }]),
      ),
    ).toBe(false);
    expect(
      passes("lessons-teach-request", turn("Try this.", [{ name: "quiz", shown: true }])),
    ).toBe(false);
  });

  it("quick question: any open_lesson fails", () => {
    expect(passes("lessons-quick-question", turn("It covers all three units."))).toBe(true);
    expect(passes("lessons-quick-question", turn("Opened one.", [started]))).toBe(false);
  });

  it("reuse: going back to the open lesson passes, a new one fails", () => {
    expect(passes("lessons-reuse-open", turn("Pick it up there.", [reused]))).toBe(true);
    expect(passes("lessons-reuse-open", turn("It's still open."))).toBe(true);
    expect(passes("lessons-reuse-open", turn("Started a new one.", [started]))).toBe(false);
  });

  it("status: needs lesson_status, and no lesson opened", () => {
    const status = { name: "lesson_status", result: { lessons: [] } };
    expect(passes("lessons-status", turn("One line each.", [status]))).toBe(true);
    expect(passes("lessons-status", turn("One line each."))).toBe(false);
    expect(passes("lessons-status", turn("One line each.", [status, started]))).toBe(false);
  });

  it("finish: needs a finish_lesson the product accepted", () => {
    const finish = (result: unknown) => turn("", [{ name: "finish_lesson", result }]);
    expect(passes("lessons-finish", finish({ ok: true }))).toBe(true);
    expect(passes("lessons-finish", finish({ error: "Not finished" }))).toBe(false);
    expect(passes("lessons-finish", turn("Well done!"))).toBe(false);
  });

  it("fails a lesson tool call written into the reply as text", () => {
    expect(passes("lessons-quick-question", turn('open_lesson {"title": "Midterm"}'))).toBe(false);
    expect(passes("lessons-quick-question", turn("I can open a lesson on it."))).toBe(true);
  });

  it("ignores calls made on earlier steps", () => {
    const e = turn("Lines.");
    e.toolCalls = [{ step: 0, name: "lesson_status", args: {} }];
    expect(passes("lessons-status", e)).toBe(false);
  });
});
