import type { AssignmentStatus, AssignmentType } from "@rakazo/contracts";
import type { AssignmentReading } from "@rakazo/core";
import { assignmentTypeFromTitle } from "@rakazo/core";
import { lmsDate, ownPageLink } from "./lms-common.js";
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

/** Blackboard ids look like "_12345_1"; the number is the item's id. */
function contentId(value: string | null | undefined): string | undefined {
  return value?.match(/^_(\d+)_1$/)?.[1];
}

function bbType(label: string, title: string): AssignmentType {
  if (/\b(?:test|quiz|survey)\b/i.test(label)) return "quiz";
  if (/\bdiscussion\b/i.test(label)) return "discussion";
  return assignmentTypeFromTitle(title);
}

function bbCourseName(document: Document): string {
  return text(
    first(document, [
      "#courseMenu_link",
      "#crumb_1 a",
      "#courseMenuPalette_paletteTitleHeading",
      ".courseName",
    ]),
  );
}

/** "Due: Dec 8, 2026 11:59 PM EST" anywhere in a text, as its date part. */
function dueIn(raw: string): string | undefined {
  return raw.match(/\bDue(?: Date)?\s*:\s*(.+?)(?=\s{2,}|$|\bPoints?\b|\bGrade\b)/i)?.[1];
}

/** The My Grades list: one row per graded item with its category, due text, grade and points. */
function readMyGrades({ document, url, now, timeZone }: PageParserInput, name: string) {
  const course = courseFields(name);
  const readings: AssignmentReading[] = [];
  let unreadable = 0;
  const seen = new Set<string>();
  for (const row of document.querySelectorAll(
    "#grades_wrapper .graded_item_row, #grades_wrapper .sortable_item_row",
  )) {
    // Category rows ("Weighted Total") carry no gradable cell.
    const cell = row.querySelector(".cell.gradable");
    const link = cell?.querySelector("a[href]");
    const category = text(cell?.querySelector(".itemCat"));
    const titleNode = (link ?? cell)?.cloneNode(true) as Element | undefined;
    for (const extra of titleNode?.querySelectorAll(".itemCat, .dueDate, .due") ?? [])
      extra.remove();
    const title = text(titleNode);
    if (!cell || !title) continue;
    const id = contentId(row.getAttribute("data-contentid") ?? row.getAttribute("data-content-id"));
    const linked = link
      ? new URL(link.getAttribute("href") ?? "", url).searchParams.get("content_id")
      : null;
    const itemId = id ?? contentId(linked);
    const key = itemId ?? `title:${title.toLowerCase()}`;
    if (seen.has(key)) continue;
    seen.add(key);

    const dueText = text(row.querySelector(".dueDate, .due")) || dueIn(text(cell)) || "";
    const dueAt = lmsDate(dueText, now, timeZone);
    if (!dueAt && /\d/.test(dueText)) unreadable++;

    const gradeText = text(row.querySelector(".cell.grade .grade"));
    const possible = text(row.querySelector(".cell.grade .pointsPossible"))
      .replace(/^\//, "")
      .trim();
    const parsed = parseScore(`${gradeText} / ${possible}`);
    const score =
      parsed.score ?? (/^\d+(?:\.\d+)?$/.test(gradeText) ? Number(gradeText) : undefined);
    const points =
      parsed.points ?? (/^\d+(?:\.\d+)?$/.test(possible) ? Number(possible) : undefined);
    const activity = text(row.querySelector(".cell.activity"));
    const status: AssignmentStatus =
      score !== undefined
        ? "graded"
        : /\bexcused\b/i.test(gradeText)
          ? "graded"
          : parseStatus(activity);
    const href = ownPageLink(link?.getAttribute("href"), url, KEPT_PARAMS);
    readings.push({
      platform: "blackboard",
      ...(itemId ? { externalId: `content:${itemId}` } : {}),
      ...course,
      title,
      type: bbType(category, title),
      ...(dueAt ? { dueAt } : {}),
      status,
      ...(score !== undefined ? { score } : {}),
      ...(points !== undefined ? { points } : {}),
      ...(href ? { url: href } : {}),
    });
  }
  return { readings, unreadable };
}

/** A content folder: list items whose icon says assignment or test, with a "Due:" line in the details. */
function readContentList({ document, url, now, timeZone }: PageParserInput, name: string) {
  const course = courseFields(name);
  const readings: AssignmentReading[] = [];
  let unreadable = 0;
  for (const item of document.querySelectorAll("#content_listContainer > li")) {
    const icon = item.querySelector("img.item_icon, img[alt]")?.getAttribute("alt") ?? "";
    if (!/\b(?:assignment|test|survey|discussion)\b/i.test(icon)) continue;
    const link = item.querySelector("h3 a[href]");
    const title = text(link ?? item.querySelector("h3"));
    const itemId = contentId(item.getAttribute("id")?.slice(16));
    if (!title) continue;
    const dueText = dueIn(text(item.querySelector(".details"))) ?? "";
    const dueAt = lmsDate(dueText, now, timeZone);
    if (dueText && !dueAt) unreadable++;
    const href = ownPageLink(link?.getAttribute("href"), url, KEPT_PARAMS);
    readings.push({
      platform: "blackboard",
      ...(itemId ? { externalId: `content:${itemId}` } : {}),
      ...course,
      title,
      type: bbType(icon, title),
      ...(dueAt ? { dueAt } : {}),
      status: "unknown",
      ...(href ? { url: href } : {}),
    });
  }
  return { readings, unreadable };
}

/**
 * Reads Blackboard Learn (classic) pages: the course's "My Grades" list and a content folder
 * listing assignments and tests. Learn Ultra pages are not readable this way and say so.
 */
export function readBlackboard(page: PageParserInput): PageParserResult<AssignmentReading> {
  const { document, url } = page;
  const grades = BLACKBOARD_GRADES_PATH.test(url.pathname);
  if (!grades && !BLACKBOARD_CONTENT_PATH.test(url.pathname)) {
    return {
      readings: [],
      warnings: [
        "Open the course's My Grades list or a content folder. Ultra pages and other pages are not read.",
      ],
    };
  }
  const name =
    bbCourseName(document) ||
    text(document.querySelector("h1")) ||
    text(document.querySelector("title"));
  if (!name) {
    return {
      readings: [],
      warnings: ["The Blackboard course name could not be read. Reload the page."],
    };
  }
  const { readings, unreadable } = grades ? readMyGrades(page, name) : readContentList(page, name);
  const warnings = unreadableDeadlines(unreadable);
  if (!readings.length) warnings.push("No assignments were found on this page.");
  return { readings, warnings };
}
