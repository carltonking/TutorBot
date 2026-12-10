import type { AssignmentReading } from "@rakazo/core";
import { assignmentTypeFromTitle } from "@rakazo/core";
import type { PageParserInput, PageParserResult } from "./page-dom.js";
import {
  courseFields,
  first,
  parseDate,
  parseScore,
  parseStatus,
  safeAssignmentUrl,
  text,
} from "./page-dom.js";

/**
 * Reads a Gradescope course page: its assignments table (one row per assignment) with the
 * title link, the status or score cell, and the due-date `<time>` tag.
 */
export function readGradescope({
  document,
  url,
}: PageParserInput): PageParserResult<AssignmentReading> {
  const readings: AssignmentReading[] = [];
  const warnings: string[] = [];

  // The course id comes from the address and the name from the page heading.
  const hasCourseId = /\/courses\/\d+/.test(url.pathname);
  const courseName = text(first(document, ["h1.courseHeader--title", "h1"]));
  if (!hasCourseId || !courseName) {
    return { readings, warnings: ["Open a Gradescope course assignment list."] };
  }
  const course = courseFields(courseName);

  const table = first(document, [
    "#assignments-student-table",
    'table[aria-label="Assignments List"]',
  ]);
  if (!table) {
    return { readings, warnings: ["Assignment list was not found. Open the course dashboard."] };
  }

  for (const row of table.querySelectorAll("tbody tr")) {
    const titleCell = first(row, ['th[scope="row"]', '[role="rowheader"]', ".table--primaryLink"]);
    const title = text(titleCell);
    if (!title) continue;

    // Open assignments link to their page; closed ones show only a title.
    const href = titleCell?.querySelector("a[href]")?.getAttribute("href");
    const assignmentUrl = href
      ? safeAssignmentUrl(new URL(href, url).href, "gradescope")
      : undefined;
    // A closed row has no link, but its submit or regrade button may still carry the id.
    const externalId =
      assignmentUrl?.match(/\/assignments\/(\d+)/)?.[1] ??
      row.getAttribute("data-assignment-id") ??
      row.querySelector("[data-assignment-id]")?.getAttribute("data-assignment-id") ??
      undefined;

    // "No Submission", or a score such as "0.0 / 25.0" (a zero is still a grade).
    const statusText = text(first(row, [".submissionStatus", "td"]));

    // The first <time> is the due date; the "Late Due Date" one is the later cutoff.
    const due = first(row, [
      'time[aria-label^="Due at"]',
      'time.submissionTimeChart--dueDate:not([aria-label^="Late"])',
    ]);
    const dueAt = parseDate(due?.getAttribute("datetime"));
    if (due && !dueAt) warnings.push(`Could not read the due date for ${title}.`);

    readings.push({
      platform: "gradescope",
      ...(externalId ? { externalId } : {}),
      ...course,
      title,
      type: assignmentTypeFromTitle(title),
      ...(dueAt ? { dueAt } : {}),
      status: parseStatus(statusText),
      ...parseScore(statusText),
      ...(assignmentUrl ? { url: assignmentUrl } : {}),
    });
  }

  if (!readings.length) warnings.push("No assignments found in this course list.");
  return { readings, warnings: warnings.slice(0, 20), listFound: true, listComplete: true };
}
