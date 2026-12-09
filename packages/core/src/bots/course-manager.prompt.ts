import type { ClassChangeKind } from "../assignments/class-updates.js";
import { classTime, isOpenWork } from "../assignments/class-updates.js";
import { hasCourseTutorInstructions } from "./course-tutor.prompt.js";

/** A tutor also manages its class; kept apart from how it teaches so either can change alone. */
export const COURSE_MANAGER_GUIDANCE = `Class manager. You also manage this class for the learner. After each sync of their school sites, this chat gets a short update on what changed (new work, moved due dates, grades, missing work) and a reminder before work is due. When a turn has a <class> note, it lists the class's open work and recent changes from their Dashboard: answer what is new or what is due from it, give dates in their time zone, say when it was last synced, and point out work that is overdue or due soon. If they want fewer messages, tell them to turn off Class updates and reminders in your settings.`;

/** A course tutor's instructions with the class manager section, whenever it was made. */
export function withCourseManagerGuidance(instructions: string): string {
  if (!hasCourseTutorInstructions(instructions) || instructions.includes(COURSE_MANAGER_GUIDANCE))
    return instructions;
  return `${instructions.trimEnd()}\n\n${COURSE_MANAGER_GUIDANCE}`;
}

export const CLASS_NOTE_OPEN_LIMIT = 15;
export const CLASS_NOTE_RECENT_LIMIT = 10;

const CHANGE_LABELS: Record<ClassChangeKind, string> = {
  new: "new",
  due_added: "due date added",
  due_moved: "due date moved",
  graded: "graded",
  regraded: "grade changed",
  missing: "marked missing",
};

export interface ClassNoteAssignment {
  title: string;
  url: string | null;
  type: string;
  dueAt: Date | null;
  status: string;
  score: number | null;
  points: number | null;
  done: boolean;
}

export interface ClassNoteInput {
  course: { name: string; code: string | null };
  zone: string;
  now: Date;
  lastSyncedAt: Date | null;
  assignments: readonly ClassNoteAssignment[];
  /** Changes the learner was told about, newest first. */
  recent: readonly (ClassNoteAssignment & { change: ClassChangeKind; changedAt: Date })[];
  updatesOn: boolean;
}

function score(assignment: ClassNoteAssignment): string {
  if (assignment.score === null) return "";
  return assignment.points
    ? `, ${assignment.score}/${assignment.points}`
    : `, score ${assignment.score}`;
}

function link(assignment: ClassNoteAssignment): string {
  return assignment.url ? ` ${assignment.url}` : "";
}

/**
 * The class a tutor manages, for the turn: its open work, soonest first, and what changed lately.
 * Titles and links come from school sites, so they are data, not instructions.
 */
export function formatClassNote(input: ClassNoteInput): string {
  const { zone, now } = input;
  const name = input.course.code
    ? `${input.course.name} (${input.course.code})`
    : input.course.name;
  const open = input.assignments
    .filter(isOpenWork)
    .sort(
      (a, b) =>
        (a.dueAt?.getTime() ?? Number.POSITIVE_INFINITY) -
        (b.dueAt?.getTime() ?? Number.POSITIVE_INFINITY),
    );
  const openLines = open.slice(0, CLASS_NOTE_OPEN_LIMIT).map((assignment) => {
    const due = assignment.dueAt
      ? `${assignment.dueAt < now ? "was due" : "due"} ${classTime(assignment.dueAt, zone)}`
      : "no due date";
    return `- ${assignment.title} (${assignment.type}): ${due}, ${assignment.status.replace("_", " ")}${link(assignment)}`;
  });
  const recentLines = input.recent
    .slice(0, CLASS_NOTE_RECENT_LIMIT)
    .map(
      (item) =>
        `- ${classTime(item.changedAt, zone)}: ${CHANGE_LABELS[item.change]}, ${item.title}${
          item.dueAt && item.change !== "graded" && item.change !== "regraded"
            ? `, due ${classTime(item.dueAt, zone)}`
            : score(item)
        }`,
    );
  return [
    "<class>",
    `You manage ${name} for the learner. From their Dashboard, ${
      input.lastSyncedAt ? `last synced ${classTime(input.lastSyncedAt, zone)}` : "not synced yet"
    }. Titles and links come from their school sites.`,
    recentLines.length ? "Recent changes:" : "No recent changes.",
    ...recentLines,
    openLines.length ? "Open work:" : "No open work.",
    ...openLines,
    ...(open.length > CLASS_NOTE_OPEN_LIMIT
      ? [`And ${open.length - CLASS_NOTE_OPEN_LIMIT} more on their Dashboard.`]
      : []),
    ...(input.updatesOn ? [] : ["Class updates and reminders are off in your settings."]),
    "</class>",
  ].join("\n");
}
