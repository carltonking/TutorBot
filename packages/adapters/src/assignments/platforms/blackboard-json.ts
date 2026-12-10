import type { AssignmentReading } from "@rakazo/core";
import { assignmentTypeFromTitle } from "@rakazo/core";
import { jsonBody } from "./lms-common.js";
import type { PageParserInput, PageParserResult } from "./page-dom.js";
import { courseFields, parseDate } from "./page-dom.js";

export const BLACKBOARD_CALENDAR_PATH = /^\/learn\/api\/public\/v1\/calendars\/items\/?$/;
const DAY_MS = 86_400_000;

const CALENDAR_REFUSED =
  "Blackboard refused this address without its own app token. Read the course's Grades or Calendar page on screen and save it with save_assignments.";

/**
 * The address of a course's due dates in Blackboard's public Calendar API, which also covers
 * Learn Ultra. Source: Blackboard's "calendar apis" guide: `since` and `until` are ISO times at
 * most 16 weeks apart, `courseId` scopes to one course and `type=GradebookColumn` to graded
 * items. It is a GET, advised in a warning for the agent to open; it is never fetched here.
 */
export function blackboardCalendarUrl(origin: string, courseId: string, now: Date): string {
  const since = new Date(now.getTime() - 3 * DAY_MS).toISOString();
  const until = new Date(now.getTime() + 15 * 7 * DAY_MS).toISOString();
  return `${origin}/learn/api/public/v1/calendars/items?courseId=${courseId}&type=GradebookColumn&since=${since}&until=${until}`;
}

/**
 * Reads the JSON a signed-in browser shows for the Calendar API: a `results` array whose
 * GradebookColumn items carry `id`, `title`, `calendarName` (the course) and `start` / `end`
 * (UTC). Other item types (office hours, personal and institution events) are skipped. The
 * calendar says nothing about a student's submission, so the status stays unknown.
 */
export function readBlackboardCalendar({
  document,
}: PageParserInput): PageParserResult<AssignmentReading> {
  const { value, error } = jsonBody(document);
  const results = (value as { results?: unknown } | undefined)?.results;
  if (error || !Array.isArray(results)) {
    const status = (value as { status?: unknown } | undefined)?.status;
    // The public API wants an OAuth token a signed-in tab does not send.
    if (status === 401 || status === 403) return { readings: [], warnings: [CALENDAR_REFUSED] };
    return {
      readings: [],
      warnings: [error ?? "The page is not a Blackboard calendar list."],
    };
  }
  const readings: AssignmentReading[] = [];
  for (const item of results) {
    if (!item || typeof item !== "object") continue;
    const entry = item as Record<string, unknown>;
    const id = typeof entry.id === "string" || typeof entry.id === "number" ? String(entry.id) : "";
    const title = typeof entry.title === "string" ? entry.title.trim() : "";
    if (entry.type !== "GradebookColumn" || !id || !title) continue;
    const course = typeof entry.calendarName === "string" ? entry.calendarName.trim() : "";
    const when = typeof entry.end === "string" ? entry.end : entry.start;
    const dueAt = typeof when === "string" ? parseDate(when) : undefined;
    readings.push({
      platform: "blackboard",
      externalId: `calendar:${id}`,
      ...courseFields(course || "Blackboard course"),
      title,
      type: assignmentTypeFromTitle(title),
      ...(dueAt ? { dueAt } : {}),
      status: "unknown",
    });
  }
  const warnings: string[] = [];
  if ((value as { paging?: { nextPage?: unknown } }).paging?.nextPage) {
    warnings.push(
      "Only the first page of the calendar is read. Open its next page and sync it too.",
    );
  }
  if (!readings.length) warnings.push("No graded items were found in this calendar window.");
  return { readings, warnings, listFound: true };
}
