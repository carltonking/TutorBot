import type { AssignmentStatus } from "@rakazo/contracts";
import type { AssignmentReading } from "@rakazo/core";
import { assignmentTypeFromTitle } from "@rakazo/core";
import { dueDateShown, dueInRow, lmsDate, ownPageLink, rowAround, rowWords } from "./lms-common.js";
import type { PageParserInput, PageParserResult } from "./page-dom.js";
import { courseFields, parseScore, parseStatus, text, unreadableDeadlines } from "./page-dom.js";

const ITEM_LINK = 'a[href*="/a/"]';
/** An assignment's page, "/c/<class>/a/<id>" with an optional "/details" and "/u/<n>" prefix. */
const ITEM_PATH = /^(?:\/u\/\d+)?\/c\/([\w-]+)\/a\/([\w-]+)(?:\/details)?\/?$/;

/**
 * Reads the assignments a Google Classroom page lists (a class's Classwork, the To-do list).
 * Classroom is a script-drawn app with generated class names, so an assignment is found by the
 * shape of its link and its row's words ("Due Dec 8, 11:59 PM", "Missing", "Turned in", a score
 * such as "8/10"). A page saved before the scripts ran, or one that shows its work in another
 * way, gives no rows and says so, and the model path reads it instead.
 */
export function readGoogleClassroom({
  document,
  url,
  now,
  timeZone,
  locale,
}: PageParserInput): PageParserResult<AssignmentReading> {
  const root = document.body;
  const name =
    document.title.replace(/\s*[-|]\s*(?:Google )?Classroom\s*$/i, "").trim() || "Google Classroom";
  const course = courseFields(name);
  const readings: AssignmentReading[] = [];
  const seen = new Set<string>();
  let unreadable = 0;
  for (const link of root.querySelectorAll(ITEM_LINK)) {
    const href = link.getAttribute("href") ?? "";
    if (!URL.canParse(href, url.href)) continue;
    const id = new URL(href, url.href).pathname.match(ITEM_PATH)?.[2];
    const title = text(link) || (link.getAttribute("aria-label") ?? "").trim();
    if (!id || !title || seen.has(id)) continue;
    seen.add(id);
    const row = rowWords(rowAround(link, root, ITEM_LINK)).replace(title, " ");
    const due = dueInRow(row);
    const shown = dueDateShown(row);
    const dueAt = due ? lmsDate(due, now, timeZone, locale) : shown === "none" ? null : undefined;
    if (shown === "date" && !dueAt) unreadable++;
    const { score, points } = parseScore(row);
    // "Done late" is handed in, so it reads as submitted.
    const parsed = parseStatus(row);
    const status: AssignmentStatus =
      score !== undefined || /\breturned\b/i.test(row)
        ? "graded"
        : parsed !== "unknown"
          ? parsed
          : /\bdone\b/i.test(row)
            ? "submitted"
            : /\bassigned\b/i.test(row)
              ? "not_started"
              : "unknown";
    const saved = ownPageLink(href, url);
    readings.push({
      platform: "google_classroom",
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
      "Google Classroom draws its lists with scripts, so no assignments could be read from this page. Read the page yourself instead.",
    );
  }
  return { readings, warnings };
}
