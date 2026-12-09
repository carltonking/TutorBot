import { describe, expect, it } from "vitest";
import type { ConceptProgress, ConceptReview } from "./teaching-progress.js";
import {
  courseProgress,
  REVIEW_INTERVAL_DAYS,
  reviewAfterAnswer,
  SECURE_LEVEL,
} from "./teaching-progress.js";
import { courseProgressText } from "./teaching-progress.prompt.js";

const DAY = 86_400_000;
const start = new Date("2030-03-01T15:00:00Z");
const later = (days: number) => new Date(start.getTime() + days * DAY);
const fresh: ConceptReview = {
  level: 0,
  dueAt: null,
  misconception: null,
  answerCount: 0,
  correctCount: 0,
  lastPracticedAt: null,
};

describe("reviewAfterAnswer", () => {
  it("schedules the first review a day after a first correct answer", () => {
    const review = reviewAfterAnswer(fresh, { result: "correct" }, start);
    expect(review).toMatchObject({ level: 1, dueAt: later(1), answerCount: 1, correctCount: 1 });
  });

  it("does not raise the level for a repeat in the same sitting", () => {
    const first = reviewAfterAnswer(fresh, { result: "correct" }, start);
    const again = reviewAfterAnswer(first, { result: "correct" }, later(0.01));
    expect(again).toMatchObject({ level: 1, dueAt: later(1), correctCount: 2 });
  });

  it("widens the gap with each spaced success, counting a slightly early review", () => {
    let review = reviewAfterAnswer(fresh, { result: "correct" }, start);
    review = reviewAfterAnswer(review, { result: "correct" }, later(0.8));
    expect(review.level).toBe(2);
    expect(review.dueAt).toEqual(later(0.8 + REVIEW_INTERVAL_DAYS[2]));
  });

  it("makes a wrong answer due at once, keeping the misconception", () => {
    const secure = { ...fresh, level: SECURE_LEVEL, dueAt: later(5), answerCount: 3 };
    const review = reviewAfterAnswer(
      secure,
      { result: "wrong", misconception: "  inverts the ratio  " },
      start,
    );
    expect(review).toMatchObject({ level: 0, dueAt: start, misconception: "inverts the ratio" });
  });

  it("brings a helped answer back tomorrow without raising the level", () => {
    const review = reviewAfterAnswer(
      { ...fresh, level: 4, dueAt: start },
      { result: "helped" },
      start,
    );
    expect(review).toMatchObject({ level: 1, dueAt: later(1), correctCount: 0 });
  });

  it("clears the misconception after a spaced success", () => {
    const missed = reviewAfterAnswer(fresh, { result: "wrong", misconception: "sign" }, start);
    expect(reviewAfterAnswer(missed, { result: "correct" }, later(1)).misconception).toBeNull();
  });

  it("changes nothing for a skipped question", () => {
    const review = { ...fresh, level: 2, dueAt: later(3), answerCount: 2 };
    expect(reviewAfterAnswer(review, { result: "skipped" }, start)).toBe(review);
  });
});

describe("course progress", () => {
  const concept = (label: string, fields: Partial<ConceptProgress>): ConceptProgress => ({
    label,
    level: 0,
    dueAt: null,
    taughtAt: null,
    answerCount: 0,
    misconception: null,
    ...fields,
  });

  it("sorts concepts into due (most overdue first), learning, secure and untried", () => {
    const progress = courseProgress(
      [
        concept("Recent", { answerCount: 1, level: 1, dueAt: later(-1) }),
        concept("Overdue", { answerCount: 2, level: 2, dueAt: later(-4) }),
        concept("Shaky", { answerCount: 1, level: 1, dueAt: later(1) }),
        concept("Solid", { answerCount: 4, level: SECURE_LEVEL, dueAt: later(6) }),
        concept("Taught", { taughtAt: later(-1) }),
        concept("Never seen", {}),
      ],
      start,
    );
    expect(progress.due.map((c) => c.label)).toEqual(["Overdue", "Recent"]);
    expect(progress.learning.map((c) => c.label)).toEqual(["Shaky"]);
    expect(progress.secure.map((c) => c.label)).toEqual(["Solid"]);
    expect(progress.untried.map((c) => c.label)).toEqual(["Taught"]);
  });

  it("describes due concepts with their last mistake and shortens long lists", () => {
    const due = Array.from({ length: 10 }, (_, index) =>
      concept(`Topic ${index}`, { answerCount: 1, dueAt: later(-1), misconception: "sign error" }),
    );
    const text = courseProgressText(courseProgress(due, start));
    expect(text).toContain("Topic 0 (last mistake: sign error)");
    expect(text).toContain("and 2 more");
    expect(courseProgressText(courseProgress([], start))).toBeUndefined();
  });
});
