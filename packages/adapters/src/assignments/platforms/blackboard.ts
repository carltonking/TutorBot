import type { AssignmentStatus, AssignmentType } from "@rakazo/contracts";
import type { AssignmentReading } from "@rakazo/core";
import { assignmentTypeFromTitle } from "@rakazo/core";
import {
  BLACKBOARD_CALENDAR_PATH,
  blackboardCalendarUrl,
  readBlackboardCalendar,
} from "./blackboard-json.js";
import { dueInRow, lmsDate, ownPageLink, rowAround, rowWords } from "./lms-common.js";
import type { PageParserInput, PageParserResult } from "./page-dom.js";
import {
  courseFields,
  first,
  parseScore,
  parseStatus,
  text,
  unreadableDeadlines,
} from "./page-dom.js";

/** Classic Learn's student grades list and a course's content folder. */
export const BLACKBOARD_GRADES_PATH = /\/webapps\/bb-mygrades-[\w-]+\/myGrades$/;
export const BLACKBOARD_CONTENT_PATH = /\/webapps\/blackboard\/content\/listContent\.jsp$/;

const KEPT_PARAMS = ["course_id", "content_id"] as const;

/** Learn's own ids look like "_12345_1"; the number is the item's id. */
function numericId(value: string | null | undefined): string | undefined {
  return value?.match(/^_(\d+)_1$/)?.[1];
}

/**
 * Blackboard Learn is closed source, so no public template says which classes its pages use;
 * only the page names (the course's "My Grades" and content folders) and the `course_id` and
 * `content_id` link parameters are documented. These readers therefore find each item by the
 * shape of its link, take its row as the nearest ancestor that holds that one link plus other
 * text, and read the due date, score and status from the words in that row.
 */
const ITEM_LINK = 'a[href*="content_id="]';
/** Links that open a gradable tool, which tells a content folder's assignments from its files. */
const TOOL_LINK =
  /\/(?:uploadAssignment|takeAssignment|assignment\/|assessment\/take|discussionboard|launchAssessment)/i;

function bbType(href: string, title: string): AssignmentType {
  if (/assessment|takeAssignment|test|quiz|survey/i.test(href)) return "quiz";
  if (/discussion/i.test(href)) return "discussion";
  return assignmentTypeFromTitle(title);
}

function readItems(
  { url, now, timeZone }: PageParserInput,
  root: Element,
  name: string,
  accept: (link: Element) => boolean,
) {
  const course = courseFields(name);
  const readings: AssignmentReading[] = [];
  let unreadable = 0;
  const seen = new Set<string>();
  for (const link of root.querySelectorAll(ITEM_LINK)) {
    if (!accept(link)) continue;
    const href = link.getAttribute("href") ?? "";
    const target = URL.canParse(href, url.href) ? new URL(href, url.href) : undefined;
    const itemId = numericId(target?.searchParams.get("content_id"));
    const title = text(link);
    if (!target || !itemId || !title || seen.has(itemId)) continue;
    seen.add(itemId);

    const row = rowWords(rowAround(link, root, ITEM_LINK)).replace(title, " ");
    const due = dueInRow(row);
    const dueAt = due ? lmsDate(due, now, timeZone) : undefined;
    if (/\bDue\b/i.test(row) && !dueAt) unreadable++;
    const { score, points } = parseScore(row);
    // late/excused: map to those statuses once the contract has them.
    const status: AssignmentStatus = score !== undefined ? "graded" : parseStatus(row);
    const link$ = ownPageLink(href, url, KEPT_PARAMS);
    readings.push({
      platform: "blackboard",
      externalId: `content:${itemId}`,
      ...course,
      title,
      type: bbType(href, title),
      ...(dueAt ? { dueAt } : {}),
      status,
      ...(score !== undefined ? { score } : {}),
      ...(points !== undefined ? { points } : {}),
      ...(link$ ? { url: link$ } : {}),
    });
  }
  return { readings, unreadable };
}

/**
 * Reads Blackboard Learn pages: a classic course's "My Grades" list and content folders (items
 * found by link shape, see above), and the Calendar API's JSON. Learn Ultra's pages are not
 * readable as markup; the result says so and names the same-origin Calendar API address that
 * lists the course's due dates.
 */
export function readBlackboard(page: PageParserInput): PageParserResult<AssignmentReading> {
  const { document, url, now } = page;
  if (BLACKBOARD_CALENDAR_PATH.test(url.pathname)) return readBlackboardCalendar(page);

  const courseId =
    url.searchParams.get("course_id") ?? url.pathname.match(/\/ultra\/courses\/(_\d+_1)/)?.[1];
  const hint = courseId
    ? [
        `Due dates for this course: open ${blackboardCalendarUrl(url.origin, courseId, now)} and sync that page.`,
      ]
    : [];

  const grades = BLACKBOARD_GRADES_PATH.test(url.pathname);
  if (!grades && !BLACKBOARD_CONTENT_PATH.test(url.pathname)) {
    return {
      readings: [],
      warnings: [
        "Learn Ultra pages and other pages cannot be read as a list. Open the course's My Grades list or a content folder.",
        ...hint,
      ],
    };
  }
  const root =
    first(document, ["#grades_wrapper", "#content_listContainer", "main", "body"]) ?? document.body;
  const name =
    text(first(document, ["#courseMenu_link", "#crumb_1 a", "h1"])) ||
    text(document.querySelector("title"));
  if (!name) {
    return {
      readings: [],
      warnings: ["The Blackboard course name could not be read. Reload the page.", ...hint],
    };
  }
  const { readings, unreadable } = readItems(page, root, name, (link) =>
    grades ? true : TOOL_LINK.test(link.getAttribute("href") ?? ""),
  );
  const warnings = unreadableDeadlines(unreadable);
  if (!readings.length) warnings.push("No assignments were found on this page.", ...hint);
  // The list's own container is there even when the course has nothing in it.
  const listFound = grades
    ? !!document.querySelector("#grades_wrapper")
    : !!document.querySelector("#content_listContainer");
  return { readings, warnings, listFound };
}
