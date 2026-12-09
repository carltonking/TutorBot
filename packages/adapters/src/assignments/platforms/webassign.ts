import type { AssignmentReading } from "@rakazo/core";
import { assignmentTypeFromTitle } from "@rakazo/core";
import type { PageParserInput, PageParserResult } from "./page-dom.js";
import {
  courseFields,
  first,
  parseDate,
  parseScore,
  safeAssignmentUrl,
  text,
  unreadableDeadlines,
} from "./page-dom.js";

/** A due cell's deadline: its machine-readable time when it carries one, else its text. */
function dueCellDate(cell: Element, timeZone: string): string | undefined {
  const machine = cell.hasAttribute("datetime") ? cell : cell.querySelector("[datetime]");
  return parseDate(machine?.getAttribute("datetime")) ?? parseDate(text(cell), timeZone);
}

/**
 * Reads a WebAssign "My Assignments" page: one table row per assignment with its link, due date
 * and score. When that table is missing (the home page), falls back to the assignment tiles.
 */
export function readWebAssign({
  document,
  url,
  now,
  timeZone,
}: PageParserInput): PageParserResult<AssignmentReading> {
  const readings: AssignmentReading[] = [];
  const warnings: string[] = [];
  let unreadableDates = 0;

  const course = first(document, ["#backNavBtn[data-section-id]", "#single-course-info"]);
  const courseName = text(course)
    .replace(/^CURRENT COURSE/, "")
    .trim();
  const hasCourseId = Boolean(
    course?.getAttribute("data-section-id") || url.searchParams.get("course"),
  );
  if (!courseName || !hasCourseId) {
    return { readings, warnings: ["Open a WebAssign course assignment list."] };
  }
  const fields = courseFields(courseName);

  for (const row of document.querySelectorAll('tr[data-test^="assignment_"]')) {
    const link = first(row, ['a[data-analytics="my-assignment-link"]', 'th[scope="row"] a[href]']);
    const href = link?.getAttribute("href");
    if (!link || !href) continue;
    const title = text(link);

    const assignmentUrl = safeAssignmentUrl(new URL(href, url).href, "webassign");
    // Row text like "5 / 10"; a bare "/ 10" still tells us the points.
    const scoreText = text(first(row, ['[data-test="score"]', "td:last-child"]));
    const { score, points } = parseScore(scoreText);
    const possible = scoreText.match(/\/\s*(\d+(?:\.\d+)?)/)?.[1];
    const dueCell = first(row, ['[data-test="due"]']);
    const dueAt = dueCell ? dueCellDate(dueCell, timeZone) : undefined;
    // A due column left empty says the work has no due date.
    const noDueDate = dueCell !== null && !text(dueCell);
    if (dueCell && text(dueCell) && !dueAt) unreadableDates++;
    const externalId = assignmentUrl ? new URL(assignmentUrl).searchParams.get("dep") : null;

    // A full score, or any score after the due date, is final; before the due date the student
    // may still be working, and with no date to tell, the page doesn't say.
    const status =
      score === undefined
        ? "not_started"
        : points !== undefined && score >= points
          ? "graded"
          : !dueAt
            ? "unknown"
            : new Date(dueAt) < now
              ? "graded"
              : "in_progress";

    readings.push({
      platform: "webassign",
      ...(externalId ? { externalId } : {}),
      ...fields,
      title,
      type: assignmentTypeFromTitle(title),
      ...(dueAt ? { dueAt } : noDueDate ? { dueAt: null } : {}),
      status,
      ...(score !== undefined ? { score } : {}),
      ...(points !== undefined ? { points } : possible ? { points: Number(possible) } : {}),
      ...(assignmentUrl ? { url: assignmentUrl } : {}),
    });
  }

  if (!readings.length) {
    // The home page lists only some assignments, as tiles labelled "Open <title> Assignment, ...".
    for (const tile of document.querySelectorAll(
      "a[data-test='assignmentLink'][data-assignment-id]",
    )) {
      const label = tile.getAttribute("aria-label") ?? "";
      const title = label.match(/^Open (.+?) Assignment,/i)?.[1];
      const externalId = tile.getAttribute("data-assignment-id");
      const href = tile.getAttribute("href");
      if (!title || !externalId || !href) continue;
      const assignmentUrl = safeAssignmentUrl(new URL(href, url).href, "webassign");
      const dueText = label.split("Due date ")[1];
      const dueAt = parseDate(dueText, timeZone);
      if (dueText && !dueAt) unreadableDates++;
      readings.push({
        platform: "webassign",
        externalId,
        ...fields,
        title,
        type: assignmentTypeFromTitle(title),
        ...(dueAt ? { dueAt } : {}),
        status: "unknown",
        ...(assignmentUrl ? { url: assignmentUrl } : {}),
      });
    }
    warnings.push(
      "Home shows only part of your coursework. Open My Assignments, then All Assignments, for full coverage.",
    );
  }

  warnings.push(...unreadableDeadlines(unreadableDates));
  if (!readings.length)
    warnings.push("No assignment rows found. Wait for the course to load and retry.");
  return { readings, warnings };
}
