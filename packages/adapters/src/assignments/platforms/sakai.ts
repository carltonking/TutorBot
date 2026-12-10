import type { AssignmentStatus } from "@rakazo/contracts";
import type { AssignmentReading } from "@rakazo/core";
import { assignmentTypeFromTitle } from "@rakazo/core";
import { lmsDate, ownPageLink } from "./lms-common.js";
import type { PageParserInput, PageParserResult } from "./page-dom.js";
import { courseFields, parseScore, parseStatus, text, unreadableDeadlines } from "./page-dom.js";

/** The student's assignment list, which Sakai draws as one server-rendered table. */
export const SAKAI_LIST_SELECTOR = "table#assignments-list";

/** Query parameters that name the assignment and the tool's own view; session state is dropped. */
const KEPT_PARAMS = ["assignmentReference", "assignmentId", "panel", "sakai_action"] as const;

/** The assignment's id inside the reference Sakai puts in its links ("/assignment/a/<site>/<id>"). */
function assignmentId(href: string): string | undefined {
  const decoded = (() => {
    try {
      return decodeURIComponent(href);
    } catch {
      return href;
    }
  })();
  return (
    decoded.match(/\/assignment\/a\/[^/&?]+\/([\w-]{8,})/)?.[1] ??
    decoded.match(/[?&]assignmentId=([\w-]+)/)?.[1]
  );
}

/** The site's title, from the page title ("Sample site: Assignments" or "Assignments - Sample site"). */
function siteName(document: Document): string {
  const parts = document.title
    .split(/\s+[-:|]\s+|:\s+/)
    .map((part) => part.trim())
    .filter((part) => part && !/^assignments?$/i.test(part));
  return parts[0] ?? "";
}

/**
 * Reads Sakai's Assignments tool list. Source: `assignment/tool/src/webapp/vm/assignment/
 * chef_assignments_list_assignments.vm` in the Sakai repository: `table#assignments-list`, each
 * row with `td[headers=title]` (a link named `asnActionLink`), `td[headers=status]`,
 * `td[headers=grade]` (a score, "/" and the maximum) and `td[headers=dueDate]` (the due time in
 * a `span.highlight`, written by `getUsersLocalDateTimeString`, e.g. "Dec 8, 2026 11:59 pm").
 * The pager's markup comes from a macro the template does not include, so any control inside
 * `.sakai-table-pagerContainer` is taken to mean there are more pages. The site title is not in
 * the template; it is taken from the page title.
 */
export function readSakai({
  document,
  url,
  now,
  timeZone,
  locale,
}: PageParserInput): PageParserResult<AssignmentReading> {
  const table = document.querySelector(SAKAI_LIST_SELECTOR);
  // A site with no assignments shows an info banner in place of the table. Only a site saved as
  // Sakai reaches here without the table, and only its tool pages are lists.
  if (!table && /\/tool\//.test(url.pathname) && document.querySelector(".sak-banner-info")) {
    return {
      readings: [],
      warnings: ["No assignments were found in this list."],
      listFound: true,
      listComplete: true,
    };
  }
  if (!table) {
    return {
      readings: [],
      warnings: ["Open the site's Assignments tool. This page has no assignment list."],
    };
  }
  const course = courseFields(siteName(document) || "Sakai site");
  const readings: AssignmentReading[] = [];
  let unreadable = 0;
  for (const row of table.querySelectorAll("tbody tr")) {
    const link = row.querySelector(
      'td[headers="title"] a[name="asnActionLink"], td[headers="title"] a',
    );
    const title = text(link);
    if (!link || !title) continue;
    const href = link.getAttribute("href") ?? "";
    const id = assignmentId(href);
    const dueCell = text(row.querySelector('td[headers="dueDate"]'));
    const dueAt = lmsDate(dueCell, now, timeZone, locale);
    if (!dueAt && /\d/.test(dueCell)) unreadable++;
    const gradeCell = text(row.querySelector('td[headers="grade"]'));
    const { score, points } = parseScore(gradeCell);
    const statusText = text(row.querySelector('td[headers="status"]'));
    const status: AssignmentStatus =
      score !== undefined || /\breturned\b/i.test(statusText) ? "graded" : parseStatus(statusText);
    const saved = ownPageLink(href, url, KEPT_PARAMS);
    readings.push({
      platform: "sakai",
      ...(id ? { externalId: `assignment:${id}` } : {}),
      ...course,
      title,
      type: assignmentTypeFromTitle(title),
      ...(dueAt ? { dueAt } : {}),
      status,
      ...(score !== undefined ? { score } : {}),
      ...(points !== undefined ? { points } : {}),
      ...(saved ? { url: saved } : {}),
    });
  }
  const warnings = unreadableDeadlines(unreadable);
  const paged = !!document.querySelector(
    ".sakai-table-pagerContainer a, .sakai-table-pagerContainer select",
  );
  if (paged) {
    warnings.push("Only this page of the list is read. Show every assignment or read each page.");
  }
  if (!readings.length) warnings.push("No assignments were found in this list.");
  return { readings, warnings, listFound: true, listComplete: !paged };
}
