import { describe, expect, it } from "vitest";
import type { ConceptProgress, ConceptReview } from "./teaching-progress.js";
import { courseProgress, reviewAfterAnswer, SECURE_LEVEL } from "./teaching-progress.js";
import { courseProgressText } from "./teaching-progress.prompt.js";

const DAY = 86_400_000;
const start = new Date("2030-03-01T15:00:00Z");
const later = (days: number) => new Date(start.getTime() + days * DAY);
/** Midnight UTC `days` after the start's day. */
const midnight = (days: number) => new Date(Date.UTC(2030, 2, 1 + days));
const fresh: ConceptReview = {
  level: 0,
  dueAt: null,
  misconception: null,
  answerCount: 0,
  correctCount: 0,
  lastPracticedAt: null,
};
const answer = (review: ConceptReview, result: "correct" | "wrong", at: Date, zone?: string) =>
  reviewAfterAnswer(review, { result }, at, zone);

describe("reviewAfterAnswer", () => {
  it("schedules the first review for the next day after a first correct answer", () => {
    const review = answer(fresh, "correct", start);
    expect(review).toMatchObject({ level: 1, dueAt: midnight(1), answerCount: 1, correctCount: 1 });
  });

  it("does not raise the level for a repeat in the same sitting", () => {
    const first = answer(fresh, "correct", start);
    const again = answer(first, "correct", later(0.01));
    expect(again).toMatchObject({ level: 1, dueAt: midnight(1), correctCount: 2 });
  });

  it("counts calendar days in the learner's zone, not 24 hours", () => {
    const zone = "America/New_York";
    // 11:30 PM and then 8:30 AM the next morning in New York: one UTC day, two local days.
    const night = answer(fresh, "correct", new Date("2030-03-02T04:30:00Z"), zone);
    const morning = answer(night, "correct", new Date("2030-03-02T13:30:00Z"), zone);
    expect(morning.level).toBe(2);
    expect(answer(night, "correct", new Date("2030-03-02T13:30:00Z")).level).toBe(1);
  });

  it("keeps a concept missed today at level 0 until a correct answer on a later day", () => {
    const missed = answer(fresh, "wrong", start);
    const sameDay = answer(missed, "correct", later(0.1));
    expect(sameDay).toMatchObject({ level: 0, correctCount: 1 });
    expect(answer(sameDay, "correct", later(1)).level).toBe(1);
  });

  it("counts a review only on or near its review day", () => {
    let review = answer(fresh, "correct", start);
    review = answer(review, "correct", later(1));
    expect(review).toMatchObject({ level: 2, dueAt: midnight(4) });
    expect(answer(review, "correct", later(3)).level).toBe(2);
    expect(answer(review, "correct", later(4)).level).toBe(3);
  });

  it("calls a concept secure only after spaced successes over at least ten days", () => {
    let review = answer(fresh, "correct", start);
    for (const day of [1, 4]) review = answer(review, "correct", later(day));
    expect(answer(review, "correct", later(9)).level).toBeLessThan(SECURE_LEVEL);
    expect(answer(review, "correct", later(10)).level).toBe(SECURE_LEVEL);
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

  it("brings a helped answer back the next day, dropping a secure concept to level 1", () => {
    const review = reviewAfterAnswer(
      { ...fresh, level: SECURE_LEVEL, dueAt: start },
      { result: "helped" },
      start,
    );
    expect(review).toMatchObject({ level: 1, dueAt: midnight(1), correctCount: 0 });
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
