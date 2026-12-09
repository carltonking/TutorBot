import type { Assignment, AssignmentSyncStatus } from "@rakazo/contracts";
import { describe, expect, it } from "vitest";
import {
  assignmentSections,
  assignmentsForTab,
  courseSummaries,
  dashboardStats,
  groupUpcoming,
  nextUp,
  sitesNotSynced,
  timeLeft,
  weekStrip,
} from "./assignment-dashboard.js";

// Tuesday, Dec 8 2026 at 10:00 local time; every date below is local too.
const NOW = new Date(2026, 11, 8, 10, 0);
const at = (day: number, hour = 12) => new Date(2026, 11, day, hour, 0).toISOString();
const stamp = "2026-12-01T00:00:00.000Z";

let nextId = 0;
function assignment(fields: Partial<Assignment>): Assignment {
  nextId += 1;
  return {
    id: `assignment-${nextId}`,
    courseId: "course-1",
    platform: "gradescope",
    platformName: "Gradescope",
    title: `Problem set ${nextId}`,
    type: "homework",
    dueAt: null,
    status: "not_started",
    completed: false,
    score: null,
    points: null,
    url: null,
    firstSeenAt: stamp,
    lastSeenAt: stamp,
    lastSyncedAt: stamp,
    estimatedMinutes: null,
    priority: "auto",
    notes: "",
    done: false,
    ...fields,
  };
}

describe("dashboardStats", () => {
  it("counts later today as due today and this week, but not work already past", () => {
    const stats = dashboardStats(
      [assignment({ dueAt: at(8, 18) }), assignment({ dueAt: at(8, 8) })],
      NOW,
    );
    expect(stats).toEqual({ dueToday: 1, thisWeek: 1, completed: 0, overdue: 1 });
  });

  it("counts only the next seven days as this week", () => {
    const stats = dashboardStats(
      [assignment({ dueAt: at(14) }), assignment({ dueAt: at(16) })],
      NOW,
    );
    expect(stats.thisWeek).toBe(1);
  });

  it("never counts completed work as overdue", () => {
    const stats = dashboardStats(
      [assignment({ dueAt: at(1), completed: true, status: "submitted" })],
      NOW,
    );
    expect(stats).toEqual({ dueToday: 0, thisWeek: 0, completed: 1, overdue: 0 });
  });

  it("treats work the student marked done as completed, never overdue", () => {
    const row = assignment({ dueAt: at(1), completed: true, done: true });
    expect(dashboardStats([row], NOW)).toMatchObject({ completed: 1, overdue: 0 });
    expect(assignmentsForTab([row], "overdue", NOW)).toEqual([]);
    expect(assignmentsForTab([row], "upcoming", NOW)).toEqual([]);
    expect(assignmentsForTab([row], "completed", NOW)).toEqual([row]);
  });

  it("leaves work without a due date out of the dated tiles", () => {
    expect(dashboardStats([assignment({ dueAt: null })], NOW)).toEqual({
      dueToday: 0,
      thisWeek: 0,
      completed: 0,
      overdue: 0,
    });
  });
});

describe("tabs and groups", () => {
  it("splits work into upcoming, overdue and completed without overlap", () => {
    const late = assignment({ dueAt: at(2) });
    const ahead = assignment({ dueAt: at(9) });
    const done = assignment({ dueAt: at(2), completed: true });
    const all = [late, ahead, done];
    expect(assignmentsForTab(all, "upcoming", NOW)).toEqual([ahead]);
    expect(assignmentsForTab(all, "overdue", NOW)).toEqual([late]);
    expect(assignmentsForTab(all, "completed", NOW)).toEqual([done]);
  });

  it("groups upcoming work by day, with no-due-date work last", () => {
    const rows = [
      assignment({ dueAt: null }),
      assignment({ dueAt: at(20) }),
      assignment({ dueAt: at(11) }),
      assignment({ dueAt: at(9) }),
      assignment({ dueAt: at(8, 23) }),
    ];
    const groups = groupUpcoming(assignmentsForTab(rows, "upcoming", NOW), NOW);
    expect(groups.map((group) => group.key)).toEqual([
      "today",
      "tomorrow",
      "later_this_week",
      "later",
      "no_date",
    ]);
  });
});

describe("nextUp", () => {
  it("picks overdue work first", () => {
    const late = assignment({ dueAt: at(5) });
    const urgent = assignment({ dueAt: at(8, 11), priority: "high" });
    expect(nextUp([urgent, late], NOW)).toEqual({ assignment: late, reason: "overdue" });
  });

  it("puts high priority ahead of an earlier deadline", () => {
    const soon = assignment({ dueAt: at(8, 11) });
    const important = assignment({ dueAt: at(20), priority: "high" });
    expect(nextUp([soon, important], NOW)?.assignment).toBe(important);
  });

  it("otherwise picks the soonest deadline and says why", () => {
    const later = assignment({ dueAt: at(15) });
    const tomorrow = assignment({ dueAt: at(9, 20) });
    expect(nextUp([later, tomorrow], NOW)).toEqual({
      assignment: tomorrow,
      reason: "due_tomorrow",
    });
  });

  it("has nothing to suggest when everything is complete", () => {
    expect(nextUp([assignment({ completed: true })], NOW)).toBeNull();
  });
});

it("says how long is left in the largest whole unit", () => {
  expect(timeLeft(assignment({ dueAt: at(8, 10) }), new Date(2026, 11, 8, 9, 30))).toEqual({
    kind: "minutes",
    value: 30,
  });
  expect(timeLeft(assignment({ dueAt: at(14, 10) }), NOW)).toEqual({ kind: "days", value: 6 });
  expect(timeLeft(assignment({ dueAt: null }), NOW)).toEqual({ kind: "none" });
});

it("marks the days in the week strip that have unfinished work", () => {
  const strip = weekStrip(
    [assignment({ dueAt: at(9) }), assignment({ dueAt: at(10), completed: true })],
    NOW,
  );
  expect(strip).toHaveLength(7);
  expect(strip.map((day) => day.due)).toEqual([0, 1, 0, 0, 0, 0, 0]);
});

it("summarizes each course's counts and next deadline", () => {
  const course = { id: "course-1", name: "Calculus", code: null, term: null, platforms: [] };
  const next = assignment({ dueAt: at(12) });
  const [summary] = courseSummaries(
    [course],
    [assignment({ completed: true }), next, assignment({ dueAt: at(20) })],
    NOW,
  );
  expect(summary).toMatchObject({ total: 3, completed: 1, remaining: 2, nextDue: next });
});

it("counts days left in calendar days, so the same day reads the same at any hour", () => {
  const morning = new Date(2026, 11, 8, 10, 0);
  // Tomorrow just past noon is 26 hours away but still one day.
  expect(timeLeft(assignment({ dueAt: at(9, 12) }), morning)).toEqual({ kind: "days", value: 1 });
  // Early and late on the same day two days out read the same.
  expect(timeLeft(assignment({ dueAt: at(10, 2) }), morning)).toEqual({ kind: "days", value: 2 });
  expect(timeLeft(assignment({ dueAt: at(10, 14) }), morning)).toEqual({ kind: "days", value: 2 });
});

describe("assignmentSections", () => {
  it("orders overdue, upcoming, no due date and completed, and leaves out empty ones", () => {
    const overdue = assignment({ dueAt: at(7) });
    const soon = assignment({ dueAt: at(9) });
    const undated = assignment({});
    const done = assignment({ dueAt: at(5), completed: true, status: "submitted" });
    const sections = assignmentSections([done, undated, soon, overdue], NOW);
    expect(sections.map((s) => [s.key, s.assignments])).toEqual([
      ["overdue", [overdue]],
      ["upcoming", [soon]],
      ["no_date", [undated]],
      ["completed", [done]],
    ]);
    expect(assignmentSections([], NOW)).toEqual([]);
  });
});

describe("sitesNotSynced", () => {
  const status: AssignmentSyncStatus = {
    state: "partial",
    reason: null,
    startedAt: null,
    lastSyncedAt: null,
    sites: [
      { name: "Gradescope", lastSyncedAt: null, synced: false },
      { name: "Example LMS", lastSyncedAt: stamp, synced: true },
    ],
    hasSchoolSites: true,
    counselorBotId: null,
  };

  it("names the missed sites of a partial sync only", () => {
    expect(sitesNotSynced(status).map((site) => site.name)).toEqual(["Gradescope"]);
    expect(sitesNotSynced({ ...status, state: "done" })).toEqual([]);
  });
});
