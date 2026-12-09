import type { AssignmentStatus } from "@rakazo/contracts";
import { COMPLETED_ASSIGNMENT_STATUSES } from "@rakazo/contracts";
import { DAY_MS, validTimezoneOrUtc, wallTime } from "../primitives/time.js";

/**
 * What a class's tutor tells the student after a sync. Every text here is composed by the server
 * from the saved assignments, so a class update costs no model run.
 */
export const CLASS_CHANGE_KINDS = [
  "new",
  "due_added",
  "due_moved",
  "graded",
  "regraded",
  "missing",
] as const;
export type ClassChangeKind = (typeof CLASS_CHANGE_KINDS)[number];

export function isClassChangeKind(value: string): value is ClassChangeKind {
  return (CLASS_CHANGE_KINDS as readonly string[]).includes(value);
}

/** An assignment as the class updates read it. */
export interface ClassAssignment {
  id: string;
  title: string;
  url: string | null;
  dueAt: Date | null;
  status: string;
  score: number | null;
  points: number | null;
  done: boolean;
}

/** What the student was last told about an assignment. */
export interface ClassNotice {
  dueAt: Date | null;
  status: string;
  score: number | null;
}

export interface ClassChange {
  kind: ClassChangeKind;
  assignment: ClassAssignment;
}

/** One course's update: a summary the first time its assignments are seen, then what changed. */
export type CourseUpdatePlan =
  | { kind: "first"; tracked: number; next?: ClassAssignment }
  | { kind: "changes"; changes: ClassChange[] };

/** A due date that moves by less than this is the same date read again, not news. */
const DUE_MOVE_MIN_MS = 60_000;
/** Lines one update shows; the rest are counted and left to the Dashboard. */
export const CLASS_UPDATE_MAX_LINES = 8;

/** Work still to do: not submitted or graded on its platform, and not marked done by the student. */
export function isOpenWork(assignment: Pick<ClassAssignment, "done" | "status">): boolean {
  return (
    !assignment.done && !COMPLETED_ASSIGNMENT_STATUSES.has(assignment.status as AssignmentStatus)
  );
}

/**
 * The status to remember after a sync. "unknown" is a page not saying, so the last known status
 * stays. Missing stays until the work is done and graded stays, so a status flapping between
 * readings never announces the same news twice.
 */
export function noticedStatus(previous: string | undefined, current: string): string {
  if (previous === undefined) return current;
  if (current === "unknown" || previous === "graded") return previous;
  if (previous === "missing" && (current === "not_started" || current === "in_progress"))
    return previous;
  return current;
}

/** What the student should hear about an assignment since its notice, if anything. */
export function classChange(
  assignment: ClassAssignment,
  notice: ClassNotice | undefined,
  now: Date,
): ClassChangeKind | undefined {
  const open = isOpenWork(assignment);
  if (!notice) {
    // Old finished work a newly added site lists is history, not news.
    const current = !assignment.dueAt || assignment.dueAt > now || assignment.status === "missing";
    return open && current ? "new" : undefined;
  }
  if (!assignment.done && assignment.status === "missing" && notice.status !== "missing")
    return "missing";
  if (assignment.score !== null) {
    if (notice.score === null) return "graded";
    if (assignment.score !== notice.score) return "regraded";
  } else if (assignment.status === "graded" && notice.status !== "graded") return "graded";
  if (!open || !assignment.dueAt) return undefined;
  if (!notice.dueAt) return "due_added";
  return Math.abs(assignment.dueAt.getTime() - notice.dueAt.getTime()) >= DUE_MOVE_MIN_MS
    ? "due_moved"
    : undefined;
}

/** The notice to keep once the student has heard about the assignment as it is now. */
export function nextClassNotice(
  assignment: ClassAssignment,
  notice: ClassNotice | undefined,
): ClassNotice {
  return {
    dueAt: assignment.dueAt ?? notice?.dueAt ?? null,
    status: noticedStatus(notice?.status, assignment.status),
    score: assignment.score ?? notice?.score ?? null,
  };
}

export function sameClassNotice(a: ClassNotice, b: ClassNotice): boolean {
  return a.dueAt?.getTime() === b.dueAt?.getTime() && a.status === b.status && a.score === b.score;
}

const CHANGE_ORDER: readonly ClassChangeKind[] = [
  "missing",
  "due_moved",
  "due_added",
  "new",
  "graded",
  "regraded",
];

/**
 * One course's update after a sync. A course none of whose assignments the student has heard of
 * is new to them: it gets one summary instead of a line for every assignment.
 */
export function planCourseUpdate(
  items: readonly { assignment: ClassAssignment; notice?: ClassNotice }[],
  now: Date,
): CourseUpdatePlan | undefined {
  if (!items.length) return undefined;
  if (items.every((item) => !item.notice)) {
    const next = items
      .map((item) => item.assignment)
      .filter((assignment) => isOpenWork(assignment) && assignment.dueAt && assignment.dueAt > now)
      .sort((a, b) => a.dueAt!.getTime() - b.dueAt!.getTime())[0];
    return { kind: "first", tracked: items.length, ...(next ? { next } : {}) };
  }
  const changes = items.flatMap(({ assignment, notice }) => {
    const kind = classChange(assignment, notice, now);
    return kind ? [{ kind, assignment }] : [];
  });
  if (!changes.length) return undefined;
  changes.sort(
    (a, b) =>
      CHANGE_ORDER.indexOf(a.kind) - CHANGE_ORDER.indexOf(b.kind) ||
      (a.assignment.dueAt?.getTime() ?? Infinity) - (b.assignment.dueAt?.getTime() ?? Infinity) ||
      a.assignment.title.localeCompare(b.assignment.title),
  );
  return { kind: "changes", changes };
}

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** The zone's wall clock at `at`, read through the UTC fields of the returned date. */
export function classWallClock(at: Date, zone: string): Date {
  return new Date(wallTime(at.getTime(), validTimezoneOrUtc(zone)));
}

/** "11:59 PM" in the zone. */
export function classClockTime(at: Date, zone: string): string {
  const wall = classWallClock(at, zone);
  const hour = wall.getUTCHours();
  const minute = String(wall.getUTCMinutes()).padStart(2, "0");
  return `${hour % 12 || 12}:${minute} ${hour < 12 ? "AM" : "PM"}`;
}

/** "Fri, Dec 11" in the zone. */
export function classDay(at: Date, zone: string): string {
  const wall = classWallClock(at, zone);
  return `${WEEKDAYS[wall.getUTCDay()]}, ${MONTHS[wall.getUTCMonth()]} ${wall.getUTCDate()}`;
}

/** "Fri, Dec 11, 11:59 PM" in the zone. */
export function classTime(at: Date, zone: string): string {
  return `${classDay(at, zone)}, ${classClockTime(at, zone)}`;
}

/** Days from `now`'s local date to `at`'s, in the zone. */
export function classDaysAhead(at: Date, now: Date, zone: string): number {
  const day = (instant: Date) => Math.floor(classWallClock(instant, zone).getTime() / DAY_MS);
  return day(at) - day(now);
}

/** Text from a school site, shown as itself in Markdown. */
export function markdownText(text: string): string {
  return text.replace(/([\\`*_[\]<>#|~])/g, "\\$1");
}

/** The assignment's title, linked to its page when it has a web address. */
export function assignmentLink(assignment: Pick<ClassAssignment, "title" | "url">): string {
  const title = markdownText(assignment.title);
  if (!assignment.url || !URL.canParse(assignment.url)) return title;
  const url = new URL(assignment.url);
  if (url.protocol !== "https:" && url.protocol !== "http:") return title;
  return `[${title}](${url.href.replace(/\(/g, "%28").replace(/\)/g, "%29")})`;
}

function grade(assignment: ClassAssignment): string {
  const number = (value: number) => String(Math.round(value * 100) / 100);
  if (assignment.score === null) return "";
  return assignment.points
    ? `${number(assignment.score)}/${number(assignment.points)}`
    : number(assignment.score);
}

function changeLine({ kind, assignment }: ClassChange, zone: string): string {
  const title = assignmentLink(assignment);
  const due = assignment.dueAt ? classTime(assignment.dueAt, zone) : "";
  const score = grade(assignment);
  switch (kind) {
    case "new":
      return due ? `New: ${title}, due ${due}` : `New: ${title}`;
    case "due_added":
      return `Due date added: ${title}, due ${due}`;
    case "due_moved":
      return `Due date moved: ${title}, now due ${due}`;
    case "graded":
      return score ? `Graded: ${title}, ${score}` : `Graded: ${title}`;
    case "regraded":
      return `Grade changed: ${title}, ${score}`;
    case "missing":
      return `Marked missing: ${title}`;
  }
}

function tracking(tracked: number): string {
  return `${tracked} ${tracked === 1 ? "assignment" : "assignments"}`;
}

function nextDue(plan: Extract<CourseUpdatePlan, { kind: "first" }>, zone: string): string {
  return plan.next?.dueAt
    ? `Next due: ${assignmentLink(plan.next)}, ${classTime(plan.next.dueAt, zone)}.`
    : "No upcoming due dates.";
}

/** The change lines, the last one counting what did not fit. */
function changeLines(changes: readonly ClassChange[], zone: string): string[] {
  const lines = changes.map((change) => `- ${changeLine(change, zone)}`);
  if (lines.length <= CLASS_UPDATE_MAX_LINES) return lines;
  const shown = lines.slice(0, CLASS_UPDATE_MAX_LINES - 1);
  return [...shown, `- And ${lines.length - shown.length} more on your Dashboard.`];
}

/** The tutor's message about its own class. */
export function classUpdateText(courseName: string, plan: CourseUpdatePlan, zone: string): string {
  const name = markdownText(courseName);
  if (plan.kind === "first")
    return `Now tracking ${tracking(plan.tracked)} in ${name}. ${nextDue(plan, zone)}`;
  return [`Updates in ${name}:`, ...changeLines(plan.changes, zone)].join("\n");
}

/** One message for the classes no tutor manages, sent in the Counselor's chat. */
export function classUpdatesDigest(
  courses: readonly { name: string; plan: CourseUpdatePlan }[],
  zone: string,
): string {
  const sections = courses.map(({ name, plan }) =>
    [
      `**${markdownText(name)}**`,
      ...(plan.kind === "first"
        ? [`- Now tracking ${tracking(plan.tracked)}. ${nextDue(plan, zone)}`]
        : changeLines(plan.changes, zone)),
    ].join("\n"),
  );
  return ["Class updates:", ...sections].join("\n\n");
}
