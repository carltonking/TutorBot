/**
 * The words the dashboard shows for assignment fields. The server sends codes (`not_started`,
 * `homework`); these turn them into translated text. `t` and `plural` come from Lingui, which
 * swaps the English for the user's language at build time.
 */
import { i18n } from "@lingui/core";
import { plural, t } from "@lingui/core/macro";
import type {
  AssignmentCourse,
  AssignmentPriority,
  AssignmentStatus,
  AssignmentSyncStatus,
  AssignmentType,
} from "@rakazo/contracts";
import type { NextUpReason, TimeLeft, UpcomingGroupKey } from "@rakazo/core";
import { sitesNotSynced } from "@rakazo/core";

export function statusLabel(status: AssignmentStatus): string {
  switch (status) {
    case "not_started":
      return t`Not started`;
    case "in_progress":
      return t`In progress`;
    case "submitted":
      return t`Submitted`;
    case "graded":
      return t`Graded`;
    case "missing":
      return t`Missing`;
    case "unknown":
      return t`Status unknown`;
    case "late":
      return t`Late`;
    case "excused":
      return t`Excused`;
    default:
      // A status a newer server sends that this build does not know yet.
      return t`Status unknown`;
  }
}

export function typeLabel(type: AssignmentType): string {
  switch (type) {
    case "homework":
      return t`Homework`;
    case "quiz":
      return t`Quiz`;
    case "exam":
      return t`Exam`;
    case "project":
      return t`Project`;
    case "reading":
      return t`Reading`;
    case "discussion":
      return t`Discussion`;
    case "lab":
      return t`Lab`;
    case "other":
      return t`Assignment`;
  }
}

/** The choices for the Priority picker, Automatic first because it is the default. */
export function priorityOptions(): { value: AssignmentPriority; label: string }[] {
  return [
    { value: "auto", label: t`Automatic` },
    { value: "high", label: t`High` },
    { value: "medium", label: t`Medium` },
    { value: "low", label: t`Low` },
  ];
}

export function timeLeftLabel(left: TimeLeft): string {
  switch (left.kind) {
    case "none":
      return t`No due date`;
    case "overdue":
      return t`Overdue`;
    case "minutes":
      return plural(left.value, { one: "# minute left", other: "# minutes left" });
    case "hours":
      return plural(left.value, { one: "# hour left", other: "# hours left" });
    case "days":
      return plural(left.value, { one: "# day left", other: "# days left" });
  }
}

export function nextUpReasonLabel(reason: NextUpReason): string {
  switch (reason) {
    case "overdue":
      return t`Past its due date and still incomplete.`;
    case "high_priority":
      return t`You marked this high priority.`;
    case "due_within_day":
      return t`Due within 24 hours and still incomplete.`;
    case "due_tomorrow":
      return t`Due tomorrow.`;
    case "next_deadline":
      return t`Your next deadline.`;
    case "no_due_date":
      return t`No due date, but still to do.`;
  }
}

/** The heading over each day group of the Upcoming tab. */
export function groupLabel(key: UpcomingGroupKey): string {
  switch (key) {
    case "today":
      return t`Today`;
    case "tomorrow":
      return t`Tomorrow`;
    case "later_this_week":
      return t`Later this week`;
    case "later":
      return t`Later`;
    case "no_date":
      return t`Other`;
  }
}

/** The course's code and platforms on one line, joined by commas: "MATH-UA 122, Gradescope". */
export function courseSubtitle(course: AssignmentCourse): string {
  return [course.code, ...course.platforms.map((platform) => platform.name)]
    .filter(Boolean)
    .join(", ");
}

/** Dates and times in the active UI language. */
const locale = () => i18n.locale || "en";

/** "Dec 13" */
export function shortDate(date: Date): string {
  return date.toLocaleDateString(locale(), { month: "short", day: "numeric" });
}

/** "Sun, Dec 13" */
export function weekdayDate(date: Date): string {
  return date.toLocaleDateString(locale(), { weekday: "short", month: "short", day: "numeric" });
}

/** "11:59 PM" */
export function timeOfDay(date: Date): string {
  return date.toLocaleTimeString(locale(), { hour: "numeric", minute: "2-digit" });
}

/** "Sunday, December 13, 2026 at 11:59 PM", for the detail dialog. */
export function fullDateTime(date: Date): string {
  return date.toLocaleString(locale(), { dateStyle: "full", timeStyle: "short" });
}

/** A percent out of 100 in the active language, such as "91.4%" with one decimal. */
export function percentLabel(value: number, decimals: number): string {
  return (value / 100).toLocaleString(locale(), {
    style: "percent",
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
}

/** "December 2026" */
export function monthYear(date: Date): string {
  return date.toLocaleDateString(locale(), { month: "long", year: "numeric" });
}

/**
 * "Name (last synced 5 minutes ago), Other (never synced)" for the sites the last sync missed, or
 * null when it missed none. `formatRelative` is the app's own "5 minutes ago".
 */
export function sitesNotSyncedLabel(
  sync: AssignmentSyncStatus,
  now: Date,
  formatRelative: (iso: string, now: Date) => string,
): string | null {
  const missed = sitesNotSynced(sync);
  if (!missed.length) return null;
  return new Intl.ListFormat(locale()).format(
    missed.map(({ name, lastSyncedAt }) =>
      lastSyncedAt
        ? t`${name} (last synced ${formatRelative(lastSyncedAt, now)})`
        : t`${name} (never synced)`,
    ),
  );
}
