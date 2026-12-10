import type { AssignmentStatus, CourseUpdateKind } from "@rakazo/contracts";
import { COMPLETED_ASSIGNMENT_STATUSES } from "@rakazo/contracts";
import { DAY_MS, validTimezoneOrUtc, wallTime } from "../primitives/time.js";

/**
 * What a class's tutor tells the student after a sync. Every text here is composed by the server
 * from the saved assignments and course updates, so a class update costs no model run.
 */
export const CLASS_CHANGE_KINDS = [
  "new",
  "due_added",
  "due_moved",
  "due_removed",
  "graded",
  "regraded",
  "missing",
  "late",
  "submitted",
  "renamed",
  "removed",
  "relisted",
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
  /** homework, quiz, exam and so on; exams and quizzes are named as such in an update. */
  type?: string;
  dueAt: Date | null;
  status: string;
  score: number | null;
  points: number | null;
  done: boolean;
  /**
   * Its course's list no longer shows it: two reads in a row of that list, on a site the sync
   * read, left it out. Never set for a site the sync could not read.
   */
  gone?: boolean;
}

/** What the student was last told about an assignment. */
export interface ClassNotice {
  dueAt: Date | null;
  status: string;
  score: number | null;
  /** The title they heard; null before titles were kept. */
  title?: string | null;
  /** False once they heard it was removed. */
  listed?: boolean;
}

export interface ClassChange {
  kind: ClassChangeKind;
  assignment: ClassAssignment;
  /** For a rename: the title the student knew. */
  previousTitle?: string;
}

/** An announcement, material, syllabus or instructor message the student has not heard of. */
export interface ClassCourseUpdate {
  id: string;
  kind: CourseUpdateKind;
  title: string;
  url: string | null;
  postedAt: Date | null;
  /** They heard of an earlier version: the page changed since. */
  edited: boolean;
}

/** One course's update: a summary the first time its assignments are seen, then what changed. */
export type CourseUpdatePlan =
  | { kind: "first"; tracked: number; next?: ClassAssignment }
  | { kind: "changes"; changes: ClassChange[]; updates: ClassCourseUpdate[] };

/** A due date that moves by less than this is the same date read again, not news. */
const DUE_MOVE_MIN_MS = 60_000;
/**
 * Work past due for longer than this is old news: the student is not told it became late, and a
 * newly added site's old open work is not announced as new.
 */
export const RECENT_PAST_DUE_MS = 7 * DAY_MS;
/** Lines one update shows; the rest are counted and left to the Dashboard. */
export const CLASS_UPDATE_MAX_LINES = 8;
/** The most of a site's title an update or note repeats. */
const SITE_TEXT_MAX = 200;

/** Work still to do: not submitted, graded or excused on its platform, and not marked done. */
export function isOpenWork(assignment: Pick<ClassAssignment, "done" | "status">): boolean {
  return (
    !assignment.done && !COMPLETED_ASSIGNMENT_STATUSES.has(assignment.status as AssignmentStatus)
  );
}

/** Open work whose due date has passed, or that its site calls late or missing. */
export function isPastDue(
  assignment: Pick<ClassAssignment, "done" | "status" | "dueAt">,
  now: Date,
): boolean {
  return (
    isOpenWork(assignment) &&
    (assignment.status === "late" ||
      assignment.status === "missing" ||
      (assignment.dueAt !== null && assignment.dueAt <= now))
  );
}

/** Past due within the last week, or a site's "late" with no date to tell how long ago. */
function recentlyPastDue(assignment: ClassAssignment, now: Date): boolean {
  if (!isPastDue(assignment, now)) return false;
  return assignment.dueAt
    ? now.getTime() - assignment.dueAt.getTime() <= RECENT_PAST_DUE_MS
    : assignment.status === "late";
}

/** The status the student hears: open work past its due date is late even if its site says less. */
function heardStatus(assignment: ClassAssignment, now: Date): string {
  if (assignment.status === "missing" || !isPastDue(assignment, now)) return assignment.status;
  return "late";
}

/**
 * The status to remember after a sync. "unknown" is a page not saying, so the last known status
 * stays. Missing stays until the work is done and graded stays, so a status flapping between
 * readings never announces the same news twice.
 */
export function noticedStatus(previous: string | undefined, current: string): string {
  if (previous === undefined) return current;
  if (current === "unknown" || previous === "graded") return previous;
  if (
    previous === "missing" &&
    (current === "not_started" || current === "in_progress" || current === "late")
  )
    return previous;
  return current;
}

const HANDED_IN = new Set(["submitted", "graded", "excused"]);

/** What the student should hear about an assignment since its notice, if anything. */
export function classChange(
  assignment: ClassAssignment,
  notice: ClassNotice | undefined,
  now: Date,
): ClassChangeKind | undefined {
  const open = isOpenWork(assignment);
  if (!notice) {
    if (assignment.gone || !open) return undefined;
    // A newly added site's old open work is history; only what is still current is news.
    if (!assignment.dueAt || assignment.dueAt > now) return "new";
    // First seen already missing: news, but as missing work, never as new work.
    if (assignment.status === "missing") return "missing";
    return recentlyPastDue(assignment, now) ? "late" : undefined;
  }
  if (assignment.gone) return notice.listed === false ? undefined : "removed";
  // Listed again after the student heard it was removed.
  if (notice.listed === false) return open ? "relisted" : undefined;
  if (!assignment.done && assignment.status === "missing" && notice.status !== "missing")
    return "missing";
  if (
    recentlyPastDue(assignment, now) &&
    assignment.status !== "missing" &&
    notice.status !== "late" &&
    notice.status !== "missing"
  )
    return "late";
  if (assignment.score !== null) {
    if (notice.score === null) return "graded";
    if (assignment.score !== notice.score) return "regraded";
  } else if (assignment.status === "graded" && notice.status !== "graded") return "graded";
  if (assignment.status === "submitted" && !HANDED_IN.has(notice.status)) return "submitted";
  if (notice.title && siteText(notice.title) !== siteText(assignment.title)) return "renamed";
  if (!open) return undefined;
  if (!assignment.dueAt) return notice.dueAt ? "due_removed" : undefined;
  if (!notice.dueAt) return "due_added";
  return Math.abs(assignment.dueAt.getTime() - notice.dueAt.getTime()) >= DUE_MOVE_MIN_MS
    ? "due_moved"
    : undefined;
}

/** The notice to keep once the student has heard about the assignment as it is now. */
export function nextClassNotice(
  assignment: ClassAssignment,
  notice: ClassNotice | undefined,
  now: Date,
): ClassNotice {
  return {
    dueAt: assignment.dueAt,
    status: noticedStatus(notice?.status, heardStatus(assignment, now)),
    score: assignment.score ?? notice?.score ?? null,
    title: assignment.title,
    listed: !assignment.gone,
  };
}

export function sameClassNotice(a: ClassNotice, b: ClassNotice): boolean {
  return (
    a.dueAt?.getTime() === b.dueAt?.getTime() &&
    a.status === b.status &&
    a.score === b.score &&
    (a.title ?? null) === (b.title ?? null) &&
    (a.listed ?? true) === (b.listed ?? true)
  );
}

const CHANGE_ORDER: readonly ClassChangeKind[] = [
  "missing",
  "late",
  "due_moved",
  "due_removed",
  "due_added",
  "new",
  "relisted",
  "removed",
  "renamed",
  "submitted",
  "graded",
  "regraded",
];

const UPDATE_ORDER: readonly CourseUpdateKind[] = [
  "message",
  "announcement",
  "syllabus",
  "material",
];

/**
 * One course's update after a sync. A course none of whose assignments the student has heard of
 * is new to them: it gets one summary instead of a line for every assignment.
 */
export function planCourseUpdate(
  items: readonly { assignment: ClassAssignment; notice?: ClassNotice }[],
  now: Date,
  updates: readonly ClassCourseUpdate[] = [],
): CourseUpdatePlan | undefined {
  if (items.length && items.every((item) => !item.notice)) {
    const next = items
      .map((item) => item.assignment)
      .filter((assignment) => isOpenWork(assignment) && assignment.dueAt && assignment.dueAt > now)
      .sort((a, b) => a.dueAt!.getTime() - b.dueAt!.getTime())[0];
    return { kind: "first", tracked: items.length, ...(next ? { next } : {}) };
  }
  const changes = items.flatMap(({ assignment, notice }): ClassChange[] => {
    const kind = classChange(assignment, notice, now);
    if (!kind) return [];
    return kind === "renamed" && notice?.title
      ? [{ kind, assignment, previousTitle: notice.title }]
      : [{ kind, assignment }];
  });
  if (!changes.length && !updates.length) return undefined;
  changes.sort(
    (a, b) =>
      CHANGE_ORDER.indexOf(a.kind) - CHANGE_ORDER.indexOf(b.kind) ||
      (a.assignment.dueAt?.getTime() ?? Infinity) - (b.assignment.dueAt?.getTime() ?? Infinity) ||
      a.assignment.title.localeCompare(b.assignment.title),
  );
  const sortedUpdates = [...updates].sort(
    (a, b) =>
      UPDATE_ORDER.indexOf(a.kind) - UPDATE_ORDER.indexOf(b.kind) ||
      (b.postedAt?.getTime() ?? 0) - (a.postedAt?.getTime() ?? 0),
  );
  return { kind: "changes", changes, updates: sortedUpdates };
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

/**
 * Text from a school site as one plain line: control characters and line breaks become spaces,
 * and it is cut to a title's length, so a title can never start a line or a section of its own.
 */
export function siteText(text: string): string {
  const line = text
    // biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what is removed
    .replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g, " ")
    // Direction overrides and isolates can make a title read as something else.
    .replace(/[\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  return line.length > SITE_TEXT_MAX ? `${line.slice(0, SITE_TEXT_MAX - 1)}…` : line;
}

/**
 * Text from a school site, shown as itself in Markdown on one line. A web address in it stays
 * plain text, never a link the site chose: "://" and "www." are escaped so nothing autolinks it.
 */
export function markdownText(text: string): string {
  return siteText(text)
    .replace(/([\\`*_[\]<>#|~!])/g, "\\$1")
    .replace(/:\/\//g, "\\://")
    .replace(/\bwww\./gi, (match) => `${match.slice(0, 3)}\\.`);
}

/** A site's web address when it is one, else null. */
export function webAddress(url: string | null | undefined): string | null {
  if (!url || !URL.canParse(url)) return null;
  const parsed = new URL(url);
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return null;
  return parsed.href.replace(/\(/g, "%28").replace(/\)/g, "%29");
}

/** The assignment's title, linked to its page when it has a web address. */
export function assignmentLink(assignment: Pick<ClassAssignment, "title" | "url">): string {
  const title = markdownText(assignment.title);
  const url = webAddress(assignment.url);
  return url ? `[${title}](${url})` : title;
}

function grade(assignment: ClassAssignment): string {
  const number = (value: number) => String(Math.round(value * 100) / 100);
  if (assignment.score === null) return "";
  return assignment.points
    ? `${number(assignment.score)}/${number(assignment.points)}`
    : number(assignment.score);
}

/** "exam" or "quiz" for work whose date is the event itself, else undefined. */
function dated(assignment: ClassAssignment): "exam" | "quiz" | undefined {
  return assignment.type === "exam" || assignment.type === "quiz" ? assignment.type : undefined;
}

const EVENT_WORDS = {
  exam: { new: "New exam", moved: "Exam moved" },
  quiz: { new: "New quiz", moved: "Quiz moved" },
} as const;

function changeLine({ kind, assignment, previousTitle }: ClassChange, zone: string): string {
  const title = assignmentLink(assignment);
  const due = assignment.dueAt ? classTime(assignment.dueAt, zone) : "";
  const score = grade(assignment);
  const event = dated(assignment);
  switch (kind) {
    case "new":
      if (event)
        return due
          ? `${EVENT_WORDS[event].new}: ${title}, ${due}`
          : `${EVENT_WORDS[event].new}: ${title}`;
      return due ? `New: ${title}, due ${due}` : `New: ${title}`;
    case "due_added":
      return event
        ? `${EVENT_WORDS[event].moved}: ${title}, ${due}`
        : `Due date added: ${title}, due ${due}`;
    case "due_moved":
      return event
        ? `${EVENT_WORDS[event].moved}: ${title}, now ${due}`
        : `Due date moved: ${title}, now due ${due}`;
    case "due_removed":
      return `Due date removed: ${title}`;
    case "graded":
      return score ? `Graded: ${title}, ${score}` : `Graded: ${title}`;
    case "regraded":
      return `Grade changed: ${title}, ${score}`;
    case "missing":
      return due ? `Marked missing: ${title}, due ${due}` : `Marked missing: ${title}`;
    case "late":
      return due ? `Past due: ${title}, was due ${due}` : `Past due: ${title}`;
    case "submitted":
      return `Submitted: ${title}`;
    case "renamed":
      return `Renamed: ${markdownText(previousTitle ?? "")}, now ${title}`;
    case "removed":
      return `No longer listed: ${title}`;
    case "relisted":
      return due ? `Listed again: ${title}, due ${due}` : `Listed again: ${title}`;
  }
}

const UPDATE_WORDS: Record<CourseUpdateKind, { new: string; edited: string }> = {
  announcement: { new: "Announcement", edited: "Announcement edited" },
  material: { new: "New material", edited: "Material updated" },
  syllabus: { new: "Syllabus posted", edited: "Syllabus updated" },
  message: { new: "Instructor message", edited: "Instructor message edited" },
};

function updateLine(update: ClassCourseUpdate): string {
  const words = UPDATE_WORDS[update.kind];
  return `${update.edited ? words.edited : words.new}: ${assignmentLink(update)}`;
}

function tracking(tracked: number): string {
  return `${tracked} ${tracked === 1 ? "assignment" : "assignments"}`;
}

function nextDue(plan: Extract<CourseUpdatePlan, { kind: "first" }>, zone: string): string {
  return plan.next?.dueAt
    ? `Next due: ${assignmentLink(plan.next)}, ${classTime(plan.next.dueAt, zone)}.`
    : "No upcoming due dates.";
}

/** Lines as a list, the last one counting what did not fit. */
export function cappedLines(lines: readonly string[]): string[] {
  const items = lines.map((line) => `- ${line}`);
  if (items.length <= CLASS_UPDATE_MAX_LINES) return items;
  const shown = items.slice(0, CLASS_UPDATE_MAX_LINES - 1);
  return [...shown, `- And ${items.length - shown.length} more on your Dashboard.`];
}

/** The change lines: assignments first, the course's own posts after them. */
function changeLines(plan: Extract<CourseUpdatePlan, { kind: "changes" }>, zone: string): string[] {
  const urgent = plan.changes.filter(
    (change) => CHANGE_ORDER.indexOf(change.kind) <= CHANGE_ORDER.indexOf("new"),
  );
  const rest = plan.changes.filter((change) => !urgent.includes(change));
  return cappedLines([
    ...urgent.map((change) => changeLine(change, zone)),
    ...plan.updates.map(updateLine),
    ...rest.map((change) => changeLine(change, zone)),
  ]);
}

/** The tutor's message about its own class. */
export function classUpdateText(courseName: string, plan: CourseUpdatePlan, zone: string): string {
  const name = markdownText(courseName);
  if (plan.kind === "first")
    return `Now tracking ${tracking(plan.tracked)} in ${name}. ${nextDue(plan, zone)}`;
  return [`Updates in ${name}:`, ...changeLines(plan, zone)].join("\n");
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
        : changeLines(plan, zone)),
    ].join("\n"),
  );
  return ["Class updates:", ...sections].join("\n\n");
}
