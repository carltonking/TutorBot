import type { AssignmentReading } from "@rakazo/core";
import { assignmentTypeFromTitle } from "@rakazo/core";
import { dueDateShown, dueInRow, lmsDate, ownPageLink, rowAround, rowWords } from "./lms-common.js";
import type { PageParserInput, PageParserResult } from "./page-dom.js";
import { courseFields, parseScore, parseStatus, text, unreadableDeadlines } from "./page-dom.js";

const ITEM_LINK = 'a[href*="/assignment/"]';
const ITEM_PATH = /^\/assignment\/(\d+)(?:\/info)?\/?$/;

/**
 * Reads the assignments a Schoology page lists (a course's materials, the upcoming list on the
 * home page). Schoology is closed source and publishes no page templates, so an assignment is
 * found by the shape of its link, `/assignment/<id>`, which its own documentation and URLs show.
 * Its row is the nearest list item or table row holding that one link, and the due date,
 * score and status are read from the words in the row. The course name comes from the page's
 * heading or title, and is "Schoology" when the page names none.
 */
export function readSchoology({
  document,
  url,
  now,
  timeZone,
  locale,
}: PageParserInput): PageParserResult<AssignmentReading> {
  const root = document.body;
  const name =
    text(document.querySelector("h1")) ||
    document.title.split(/\s+[|:-]\s+/)[0]?.trim() ||
    "Schoology";
  const course = courseFields(name);
  const readings: AssignmentReading[] = [];
  const seen = new Set<string>();
  let unreadable = 0;
  for (const link of root.querySelectorAll(ITEM_LINK)) {
    const href = link.getAttribute("href") ?? "";
    if (!URL.canParse(href, url.href)) continue;
    const id = new URL(href, url.href).pathname.match(ITEM_PATH)?.[1];
    const title = text(link);
    if (!id || !title || seen.has(id)) continue;
    seen.add(id);
    const row = rowWords(rowAround(link, root, ITEM_LINK)).replace(title, " ");
    const due = dueInRow(row);
    const shown = dueDateShown(row);
    const dueAt = due ? lmsDate(due, now, timeZone, locale) : shown === "none" ? null : undefined;
    if (shown === "date" && !dueAt) unreadable++;
    const { score, points } = parseScore(row);
    const status = score !== undefined ? "graded" : parseStatus(row);
    const saved = ownPageLink(href, url);
    readings.push({
      platform: "schoology",
      externalId: `assignment:${id}`,
      ...course,
      title,
      type: assignmentTypeFromTitle(title),
      ...(dueAt !== undefined ? { dueAt } : {}),
      status,
      ...(score !== undefined ? { score } : {}),
      ...(points !== undefined ? { points } : {}),
      ...(saved ? { url: saved } : {}),
    });
  }
  const warnings = unreadableDeadlines(unreadable);
  if (!readings.length) {
    warnings.push(
      "No assignment links were found. Open a course's materials or the home page's upcoming list.",
    );
  }
  return { readings, warnings };
}
