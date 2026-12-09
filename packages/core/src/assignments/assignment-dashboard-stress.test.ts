import type { Assignment, AssignmentCourse } from "@rakazo/contracts";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  assignmentsForTab,
  dashboardStats,
  groupUpcoming,
  searchAssignments,
  upcomingGroupOf,
} from "./assignment-dashboard.js";

// These tests pin the clock with exact UTC instants and switch the process time zone, so they
// behave the same on a laptop in any country. The dashboard reads the browser's zone, which is
// the student's zone, so "today" must follow that zone and not the machine running the tests.
const realZone = process.env.TZ;
afterAll(() => {
  if (realZone === undefined) delete process.env.TZ;
  else process.env.TZ = realZone;
});
function inZone(zone: string) {
  beforeAll(() => {
    process.env.TZ = zone;
  });
}

const stamp = "2026-01-01T00:00:00.000Z";
let nextId = 0;
function assignment(fields: Partial<Assignment>): Assignment {
  nextId += 1;
  return {
    id: `a-${nextId}`,
    courseId: "course-1",
    platform: "canvas",
    platformName: "Canvas",
    title: `Work ${nextId}`,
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

describe("midnight boundaries in the student's time zone (Los Angeles)", () => {
  inZone("America/Los_Angeles");
  // 10:00 on Tuesday Dec 8 2026 in Los Angeles (UTC-8).
  const now = new Date("2026-12-08T18:00:00.000Z");

  it("treats 23:59 as today and 00:00 as tomorrow", () => {
    const lateTonight = assignment({ dueAt: "2026-12-09T07:59:00.000Z" }); // 23:59 PST Dec 8
    const midnight = assignment({ dueAt: "2026-12-09T08:00:00.000Z" }); // 00:00 PST Dec 9
    expect(upcomingGroupOf(lateTonight, now)).toBe("today");
    expect(upcomingGroupOf(midnight, now)).toBe("tomorrow");
    expect(dashboardStats([lateTonight, midnight], now).dueToday).toBe(1);
  });

  it("does not call work due this evening in UTC terms 'tomorrow'", () => {
    // 03:00 UTC Dec 9 is still 19:00 on Dec 8 for the student.
    expect(upcomingGroupOf(assignment({ dueAt: "2026-12-09T03:00:00.000Z" }), now)).toBe("today");
  });

  it("makes work due exactly now upcoming, and one second ago overdue", () => {
    const exactly = assignment({ dueAt: now.toISOString() });
    const justPast = assignment({ dueAt: "2026-12-08T17:59:59.000Z" });
    expect(assignmentsForTab([exactly, justPast], "upcoming", now)).toEqual([exactly]);
    expect(assignmentsForTab([exactly, justPast], "overdue", now)).toEqual([justPast]);
  });
});

describe("the same instant for students in different zones", () => {
  const instant = new Date("2026-12-08T04:00:00.000Z");
  const due = assignment({ dueAt: "2026-12-08T20:00:00.000Z" });

  describe("Pacific/Auckland", () => {
    inZone("Pacific/Auckland");
    it("is already Dec 8 afternoon, so the work is due today", () => {
      // 17:00 NZDT Dec 8 now; due 09:00 NZDT Dec 9.
      expect(upcomingGroupOf(due, instant)).toBe("tomorrow");
    });
  });
});

describe("daylight saving weeks", () => {
  inZone("America/Los_Angeles");

  it("keeps 'Later this week' to calendar days across the March spring-forward", () => {
    // Wed Mar 4 2026 10:00 PST. Clocks jump on Sun Mar 8.
    const now = new Date("2026-03-04T18:00:00.000Z");
    // Tue Mar 10 23:00 PDT is calendar day 6 ahead; Wed Mar 11 00:30 PDT is day 7 ahead.
    const sixDays = assignment({ dueAt: "2026-03-11T06:00:00.000Z" });
    const sevenDays = assignment({ dueAt: "2026-03-11T07:30:00.000Z" });
    expect(upcomingGroupOf(sixDays, now)).toBe("later_this_week");
    expect(upcomingGroupOf(sevenDays, now)).toBe("later");
  });

  it("counts 'next 7 days' as seven calendar days across the March spring-forward", () => {
    // Wed Mar 4 10:00 PST. Seven calendar days later is Wed Mar 11 10:00 PDT, which is only
    // 167 real hours away because the clocks lost an hour. Work due at 10:30 PDT is past it.
    const now = new Date("2026-03-04T18:00:00.000Z");
    const justPastWeek = assignment({ dueAt: "2026-03-11T17:30:00.000Z" }); // 10:30 PDT Mar 11
    const justInside = assignment({ dueAt: "2026-03-11T16:30:00.000Z" }); // 09:30 PDT Mar 11
    expect(dashboardStats([justPastWeek, justInside], now).thisWeek).toBe(1);
  });

  it("counts 'next 7 days' as seven calendar days across the November fall-back", () => {
    // Wed Oct 28 10:00 PDT. Clocks gain an hour on Sun Nov 1, so seven calendar days later
    // (Wed Nov 4 10:00 PST) is 169 real hours away.
    const now = new Date("2026-10-28T17:00:00.000Z");
    const inside = assignment({ dueAt: "2026-11-04T17:30:00.000Z" }); // 09:30 PST Nov 4
    const outside = assignment({ dueAt: "2026-11-04T18:30:00.000Z" }); // 10:30 PST Nov 4
    expect(dashboardStats([inside, outside], now).thisWeek).toBe(1);
  });

  it("groups a Sunday-morning fall-back day correctly", () => {
    const now = new Date("2026-11-01T07:00:00.000Z"); // 00:00 PDT Nov 1 (25-hour day ahead)
    const lateSunday = assignment({ dueAt: "2026-11-02T07:30:00.000Z" }); // 23:30 PST Nov 1
    const monday = assignment({ dueAt: "2026-11-02T08:00:00.000Z" }); // 00:00 PST Nov 2
    expect(upcomingGroupOf(lateSunday, now)).toBe("today");
    expect(upcomingGroupOf(monday, now)).toBe("tomorrow");
  });
});

describe("completed means submitted or graded only", () => {
  const now = new Date("2026-12-08T18:00:00.000Z");
  it("keeps missing, started and unknown work out of Completed, even with a score", () => {
    const rows = (["missing", "in_progress", "unknown", "not_started"] as const).map((status) =>
      assignment({ status, score: 5, dueAt: "2026-12-01T00:00:00.000Z" }),
    );
    expect(dashboardStats(rows, now)).toMatchObject({ completed: 0, overdue: 4 });
    expect(assignmentsForTab(rows, "completed", now)).toEqual([]);
  });

  it("counts a late submission as completed and never overdue", () => {
    const late = assignment({
      status: "submitted",
      completed: true,
      dueAt: "2026-12-01T00:00:00.000Z",
    });
    expect(dashboardStats([late], now)).toMatchObject({ completed: 1, overdue: 0 });
  });

  it("lists work with no due date under Upcoming, in its own group, never overdue", () => {
    const undated = assignment({});
    expect(dashboardStats([undated], now)).toEqual({
      dueToday: 0,
      thisWeek: 0,
      completed: 0,
      overdue: 0,
    });
    expect(groupUpcoming([undated], now).map((group) => group.key)).toEqual(["no_date"]);
  });
});

describe("searching", () => {
  const course: AssignmentCourse = {
    id: "course-1",
    name: "Café Culture (Honors)",
    code: "MATH-UA 122",
    term: null,
    platforms: [],
  };
  const byId = new Map([[course.id, course]]);
  const rows = [
    assignment({ title: "Quiz [1] (draft) *final* a.b\\c" }),
    assignment({ title: "Résumé workshop 📚", platformName: "WebAssign" }),
    assignment({ title: "Plain" }),
  ];
  const find = (query: string) => searchAssignments(rows, query, byId).map((row) => row.title);

  it("treats regular-expression characters as plain text", () => {
    for (const query of [
      "(",
      "[",
      "*",
      "\\",
      ".",
      "[1]",
      "a.b\\c",
      "(draft)",
      "+",
      "?",
      "$",
      "^",
    ]) {
      expect(() => find(query)).not.toThrow();
    }
    expect(find("[1]")).toEqual(["Quiz [1] (draft) *final* a.b\\c"]);
    expect(find("*final*")).toEqual(["Quiz [1] (draft) *final* a.b\\c"]);
    expect(find("a.c")).toEqual([]);
  });

  it("finds emoji and ignores case and surrounding spaces", () => {
    expect(find("  📚 ")).toEqual(["Résumé workshop 📚"]);
    expect(find("WEBASSIGN")).toEqual(["Résumé workshop 📚"]);
    expect(find("math-ua")).toHaveLength(3);
  });

  it("matches letters with accents whether or not the student types the accent", () => {
    expect(find("resume")).toEqual(["Résumé workshop 📚"]);
    expect(find("RÉSUMÉ")).toEqual(["Résumé workshop 📚"]);
    expect(find("cafe culture")).toHaveLength(3);
    // The same letter written as "e" plus a separate accent mark still matches.
    expect(find("résumé")).toEqual(["Résumé workshop 📚"]);
  });
});
