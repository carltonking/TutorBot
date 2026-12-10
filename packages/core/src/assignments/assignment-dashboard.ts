/**
 * The Assignments dashboard's math, kept free of React so it can be tested on its own. Every
 * function takes `now` as a parameter instead of reading the clock, so a test can pin the day.
 * All day boundaries are in the browser's local time, the same days the student sees.
 */
import type {
  Assignment,
  AssignmentCourse,
  AssignmentSyncSite,
  AssignmentSyncStatus,
} from "@rakazo/contracts";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

/** Midnight at the start of `date`'s day. */
export function startOfDay(date: Date): Date {
  const start = new Date(date);
  start.setHours(0, 0, 0, 0);
  return start;
}

/** The same time `days` calendar days later (or earlier when negative). */
export function addDays(date: Date, days: number): Date {
  const next = new Date(date);
  next.setDate(next.getDate() + days);
  return next;
}

export function sameDay(a: Date, b: Date): boolean {
  return a.toDateString() === b.toDateString();
}

/** The due date as a Date, or null when the platform gave none. */
export function dueDate(assignment: Assignment): Date | null {
  return assignment.dueAt ? new Date(assignment.dueAt) : null;
}

/** Past its due date and not done. Completed work is never overdue, even when it was late. */
export function isOverdue(assignment: Assignment, now: Date): boolean {
  const due = dueDate(assignment);
  return !assignment.completed && due !== null && due < now;
}

/** Earliest due first; work without a due date goes last. Ties fall back to the title. */
function byDueThenTitle(a: Assignment, b: Assignment): number {
  const aDue = a.dueAt ? Date.parse(a.dueAt) : Number.POSITIVE_INFINITY;
  const bDue = b.dueAt ? Date.parse(b.dueAt) : Number.POSITIVE_INFINITY;
  return aDue - bDue || a.title.localeCompare(b.title);
}

// ---------------------------------------------------------------------------------------------
// The four stat tiles
// ---------------------------------------------------------------------------------------------

export type DashboardStats = {
  /** Not done, due later today (already past today counts as overdue instead). */
  dueToday: number;
  /** Not done, due in the next seven days from now. */
  thisWeek: number;
  /** Submitted or graded on the platform. */
  completed: number;
  /** Not done and past the due date. */
  overdue: number;
};

export function dashboardStats(assignments: readonly Assignment[], now: Date): DashboardStats {
  // Seven calendar days from now at the same clock time. Adding 7 * 24 hours instead would end
  // an hour early or late in a week where the clocks change, and disagree with the day groups.
  const weekEnd = addDays(now, 7);
  const stats: DashboardStats = { dueToday: 0, thisWeek: 0, completed: 0, overdue: 0 };
  for (const assignment of assignments) {
    if (assignment.completed) {
      stats.completed += 1;
      continue;
    }
    const due = dueDate(assignment);
    if (!due) continue;
    if (due < now) {
      stats.overdue += 1;
      continue;
    }
    if (sameDay(due, now)) stats.dueToday += 1;
    if (due < weekEnd) stats.thisWeek += 1;
  }
  return stats;
}

// ---------------------------------------------------------------------------------------------
// The list's tabs and the Upcoming groups
// ---------------------------------------------------------------------------------------------

export type AssignmentTab = "upcoming" | "overdue" | "completed";

/**
 * The assignments one tab shows, in the order it shows them: Upcoming and Overdue soonest due
 * first, Completed most recently due first.
 */
export function assignmentsForTab(
  assignments: readonly Assignment[],
  tab: AssignmentTab,
  now: Date,
): Assignment[] {
  if (tab === "completed") {
    return assignments.filter((a) => a.completed).sort((a, b) => byDueThenTitle(b, a));
  }
  if (tab === "overdue") {
    return assignments.filter((a) => isOverdue(a, now)).sort(byDueThenTitle);
  }
  return assignments.filter((a) => !a.completed && !isOverdue(a, now)).sort(byDueThenTitle);
}

/**
 * Lower-cases and strips accents so "resume" finds "Résumé" and "CAFE" finds "Café". Splitting
 * each letter from its accent mark (NFD) lets the marks be removed; either way of writing an
 * accented letter gives the same result.
 */
export function searchable(text: string): string {
  return text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
}

/** Keeps the assignments whose title, course name or code, or platform contains the query. */
export function searchAssignments(
  assignments: readonly Assignment[],
  query: string,
  coursesById: ReadonlyMap<string, AssignmentCourse>,
): Assignment[] {
  const needle = searchable(query.trim());
  if (!needle) return [...assignments];
  return assignments.filter((assignment) => {
    const course = coursesById.get(assignment.courseId);
    const haystack = [assignment.title, assignment.platformName, course?.name, course?.code]
      .filter(Boolean)
      .join(" ");
    return searchable(haystack).includes(needle);
  });
}

export type UpcomingGroupKey = "today" | "tomorrow" | "later_this_week" | "later" | "no_date";

const GROUP_ORDER: readonly UpcomingGroupKey[] = [
  "today",
  "tomorrow",
  "later_this_week",
  "later",
  "no_date",
];

/** Which Upcoming group an assignment falls in, by its due day. */
export function upcomingGroupOf(assignment: Assignment, now: Date): UpcomingGroupKey {
  const due = dueDate(assignment);
  if (!due) return "no_date";
  const today = startOfDay(now);
  if (due < addDays(today, 1)) return "today";
  if (due < addDays(today, 2)) return "tomorrow";
  if (due < addDays(today, 7)) return "later_this_week";
  return "later";
}

/** The list split into its day groups, in order, leaving out empty groups. */
export function groupUpcoming(
  assignments: readonly Assignment[],
  now: Date,
): { key: UpcomingGroupKey; assignments: Assignment[] }[] {
  const groups = new Map<UpcomingGroupKey, Assignment[]>();
  for (const assignment of assignments) {
    const key = upcomingGroupOf(assignment, now);
    groups.set(key, [...(groups.get(key) ?? []), assignment]);
  }
  return GROUP_ORDER.flatMap((key) => {
    const rows = groups.get(key);
    return rows ? [{ key, assignments: rows }] : [];
  });
}

// ---------------------------------------------------------------------------------------------
// Next up: the single best thing to work on now
// ---------------------------------------------------------------------------------------------

/** Why an assignment was picked, as a key the page turns into a sentence. */
export type NextUpReason =
  | "overdue"
  | "high_priority"
  | "due_within_day"
  | "due_tomorrow"
  | "next_deadline"
  | "no_due_date";

/**
 * Picks the best next assignment: overdue work first, then what the student marked high
 * priority, then whatever is due soonest. Returns null when nothing is left to do.
 */
export function nextUp(
  assignments: readonly Assignment[],
  now: Date,
): { assignment: Assignment; reason: NextUpReason } | null {
  // Lower rank wins: 0 overdue, 1 high priority, 2 everything else.
  const rank = (a: Assignment) => (isOverdue(a, now) ? 0 : a.priority === "high" ? 1 : 2);
  const best = assignments
    .filter((a) => !a.completed)
    .sort((a, b) => rank(a) - rank(b) || byDueThenTitle(a, b))[0];
  if (!best) return null;
  return { assignment: best, reason: nextUpReason(best, now) };
}

function nextUpReason(assignment: Assignment, now: Date): NextUpReason {
  if (isOverdue(assignment, now)) return "overdue";
  if (assignment.priority === "high") return "high_priority";
  const due = dueDate(assignment);
  if (!due) return "no_due_date";
  const hoursLeft = (due.getTime() - now.getTime()) / HOUR;
  if (hoursLeft <= 24) return "due_within_day";
  if (hoursLeft <= 48) return "due_tomorrow";
  return "next_deadline";
}

// ---------------------------------------------------------------------------------------------
// Time left, the right column and the calendar
// ---------------------------------------------------------------------------------------------

/** How long until the due time, in the largest whole unit that reads well. */
export type TimeLeft =
  | { kind: "none" }
  | { kind: "overdue" }
  | { kind: "minutes" | "hours" | "days"; value: number };

export function timeLeft(assignment: Assignment, now: Date): TimeLeft {
  const due = dueDate(assignment);
  if (!due) return { kind: "none" };
  const minutes = Math.ceil((due.getTime() - now.getTime()) / MINUTE);
  if (minutes < 0) return { kind: "overdue" };
  if (minutes < 60) return { kind: "minutes", value: minutes };
  if (minutes < 24 * 60) return { kind: "hours", value: Math.floor(minutes / 60) };
  // Whole calendar days, like the Today, Tomorrow and Later groups: something due tomorrow reads
  // "1 day left" at any hour. Rounding covers a 23- or 25-hour day at a clock change.
  const days = Math.round((startOfDay(due).getTime() - startOfDay(now).getTime()) / (24 * HOUR));
  return { kind: "days", value: Math.max(1, days) };
}

/** Seven days starting today, each with how many unfinished assignments are due that day. */
export function weekStrip(
  assignments: readonly Assignment[],
  now: Date,
): { date: Date; due: number }[] {
  const today = startOfDay(now);
  return Array.from({ length: 7 }, (_, index) => {
    const date = addDays(today, index);
    const due = assignments.filter((a) => {
      const at = dueDate(a);
      return !a.completed && at !== null && sameDay(at, date);
    }).length;
    return { date, due };
  });
}

/** The next few unfinished assignments that are still ahead, soonest first. */
export function comingUp(assignments: readonly Assignment[], now: Date, limit = 3): Assignment[] {
  return assignments
    .filter((a) => {
      const due = dueDate(a);
      return !a.completed && due !== null && due >= now;
    })
    .sort(byDueThenTitle)
    .slice(0, limit);
}

/** Every assignment due on `day`, soonest first. */
export function dueOnDay(assignments: readonly Assignment[], day: Date): Assignment[] {
  return assignments
    .filter((a) => {
      const due = dueDate(a);
      return due !== null && sameDay(due, day);
    })
    .sort(byDueThenTitle);
}

/**
 * The days a month view shows: whole weeks from the Sunday on or before the 1st to the Saturday
 * on or after the last day, so the grid is always 7 columns wide.
 */
export function monthGrid(month: Date): Date[] {
  const first = new Date(month.getFullYear(), month.getMonth(), 1);
  const last = new Date(month.getFullYear(), month.getMonth() + 1, 0);
  const start = addDays(first, -first.getDay());
  const end = addDays(last, 6 - last.getDay());
  const days: Date[] = [];
  for (let day = start; day <= end; day = addDays(day, 1)) days.push(day);
  return days;
}

// ---------------------------------------------------------------------------------------------
// Course cards
// ---------------------------------------------------------------------------------------------

export type CourseSummary = {
  course: AssignmentCourse;
  total: number;
  completed: number;
  /** Not done yet, overdue included. */
  remaining: number;
  /** The soonest unfinished assignment still ahead, if any. */
  nextDue: Assignment | null;
};

export function courseSummaries(
  courses: readonly AssignmentCourse[],
  assignments: readonly Assignment[],
  now: Date,
): CourseSummary[] {
  return courses.map((course) => {
    const work = assignments.filter((a) => a.courseId === course.id);
    const completed = work.filter((a) => a.completed).length;
    return {
      course,
      total: work.length,
      completed,
      remaining: work.length - completed,
      nextDue: comingUp(work, now, 1)[0] ?? null,
    };
  });
}

// ---------------------------------------------------------------------------------------------
// Sync status and the phone's sections
// ---------------------------------------------------------------------------------------------

/** The sites the last sync missed; only a partial sync names any. */
export function sitesNotSynced(sync: AssignmentSyncStatus): AssignmentSyncSite[] {
  return sync.state === "partial" ? sync.sites.filter((site) => !site.synced) : [];
}

export type AssignmentSectionKey = "overdue" | "upcoming" | "no_date" | "completed";

/**
 * The list as the phone shows it: Overdue, Upcoming (with a due date), No due date and
 * Completed, each in the order its web tab uses, leaving out empty sections.
 */
export function assignmentSections(
  assignments: readonly Assignment[],
  now: Date,
): { key: AssignmentSectionKey; assignments: Assignment[] }[] {
  const upcoming = assignmentsForTab(assignments, "upcoming", now);
  const sections: { key: AssignmentSectionKey; assignments: Assignment[] }[] = [
    { key: "overdue", assignments: assignmentsForTab(assignments, "overdue", now) },
    { key: "upcoming", assignments: upcoming.filter((a) => dueDate(a) !== null) },
    { key: "no_date", assignments: upcoming.filter((a) => dueDate(a) === null) },
    { key: "completed", assignments: assignmentsForTab(assignments, "completed", now) },
  ];
  return sections.filter((section) => section.assignments.length > 0);
}
