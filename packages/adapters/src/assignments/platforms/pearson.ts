import type { AssignmentStatus } from "@rakazo/contracts";
import type { AssignmentReading } from "@rakazo/core";
import type { PageParserInput, PageParserResult } from "./page-dom.js";
import { courseFields, first, hour24, parseScore, text, zonedWallTime } from "./page-dom.js";

/**
 * A Pearson due date such as "09/25/26 11:59pm" (month/day/year). The page shows wall-clock
 * time with no offset, so it is read in the given zone, with daylight saving worked out for
 * that date. Undefined for anything unreadable or impossible.
 */
export function zonedPearsonDate(raw: string, timeZone: string): string | undefined {
  const match = raw.match(/(\d{2})\/(\d{2})\/(20\d{2}|\d{2})\s*(\d{1,2}):(\d{2})\s*(am|pm)/i);
  if (!match) return undefined;
  const hour = hour24(Number(match[4]), match[6] ?? "");
  if (hour === undefined) return undefined;
  const year = Number(match[3]);
  return zonedWallTime(
    {
      year: year < 100 ? 2000 + year : year,
      month: Number(match[1]),
      day: Number(match[2]),
      hour,
      minute: Number(match[5]),
    },
    timeZone,
  );
}

/**
 * Reads a Pearson course "Homework and Tests" table: one row per assignment with the due date,
 * attempts and score. Pearson launches assignments with javascript: links, so no URL is kept;
 * the id inside the link (or the score cell's id) is kept as the externalId instead.
 */
export function readPearson({
  document,
  timeZone,
}: PageParserInput): PageParserResult<AssignmentReading> {
  const readings: AssignmentReading[] = [];
  const warnings: string[] = [];

  const table = first(document, [
    "#ctl00_ctl00_InsideForm_MasterContent_gridAssignments",
    'table[summary="Assignments in your course"]',
  ]);
  // The footer says "This course (<name>) is based on <book>".
  const courseName = text(document.querySelector("#masterfooter")).match(
    /This course \((.+?)\) is based on/,
  )?.[1];
  if (!table || !courseName) {
    return { readings, warnings: ["Open Pearson, then Assignments, then Homework and Tests."] };
  }
  const course = courseFields(courseName);

  for (const row of table.querySelectorAll("tr")) {
    const header = row.querySelector('th[scope="row"]');
    if (!header) continue;
    const title = text(header.querySelector("a"));
    if (!title) continue;

    const cells = [...row.children];
    const dueText = cells[0]?.textContent?.trim() ?? "";

    // The launch link looks like javascript:doHomework(123, ...); only the id is used.
    const action = header.querySelector("a")?.getAttribute("href") ?? "";
    const scoreCell = cells.at(-1);
    // Scores loaded later sit in an element with an id like "Q_123_IVF_4_False".
    const callbackId = scoreCell?.querySelector("[id]")?.id ?? "";
    const externalId =
      action.match(/do(?:Homework|Test)\((\d+)/)?.[1] ?? callbackId.match(/^[HQ]_(\d+)_/)?.[1];

    const rawScore = text(scoreCell);
    const { score, points } = parseScore(rawScore);
    const percentage = rawScore.match(/(\d+(?:\.\d+)?)\s*%/)?.[1];
    // The cell before the score reads like "1 of 3" attempts used.
    const attempted = text(cells.at(-2)).match(/^(\d+)\s*of/);

    let status: AssignmentStatus = "unknown";
    if (score !== undefined || percentage !== undefined) status = "graded";
    else if (/see score/i.test(rawScore)) status = "submitted";
    else if (/past due/i.test(rawScore)) status = "not_started";
    else if (attempted && Number(attempted[1]) > 0) status = "in_progress";

    const dueAt = zonedPearsonDate(dueText, timeZone);
    readings.push({
      platform: "pearson",
      ...(externalId ? { externalId } : {}),
      ...course,
      title,
      type: /quiz/i.test(text(header)) ? "quiz" : "homework",
      ...(dueAt ? { dueAt } : {}),
      status,
      ...(score !== undefined ? { score } : {}),
      ...(points !== undefined ? { points } : {}),
    });
  }

  // Links reading "See score" still need to be opened to show the number.
  const hidden = [...table.querySelectorAll("a")].filter((a) => /^see score/i.test(text(a))).length;
  if (hidden)
    warnings.push(`${hidden} Pearson scores could not be expanded; try reading the page again.`);
  return { readings, warnings, listFound: true };
}
