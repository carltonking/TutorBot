import type { AssignmentStatus } from "@rakazo/contracts";
import type { AssignmentReading } from "@rakazo/core";
import { assignmentTypeFromTitle } from "@rakazo/core";
import type { PageParserInput, PageParserResult } from "./page-dom.js";
import {
  courseFields,
  parseDate,
  parseScore,
  safeAssignmentUrl,
  text,
  unreadableDeadlines,
} from "./page-dom.js";

/** The d2l pages that list a course's assignments. Every school hosts them on its own address. */
export const BRIGHTSPACE_ASSIGNMENT_LIST_PATH =
  /^\/d2l\/lms\/dropbox\/(?:user\/folders_list|dropbox)\.d2l$/;

/** The d2l page that lists a course's quizzes: a list of its own, not part of the assignments. */
export const BRIGHTSPACE_QUIZ_LIST_PATH = /^\/d2l\/lms\/quizzing\/user\/quizzes_list\.d2l$/;

/** A dates cell's "Due on ..." part, wherever it sits ("Starts ... Due on ... Ends ..."). */
const DUE_PART = /\bDue\b.*$/i;

/**
 * A Brightspace due date such as "Due on Oct 15, 2026 11:59 PM", also inside a longer dates
 * text. The page shows wall-clock time with no offset, so it is read in the given zone (daylight
 * saving worked out per date). Undefined for anything ambiguous or impossible.
 */
export function brightspaceDate(raw: string, timeZone: string): string | undefined {
  return parseDate(raw.match(DUE_PART)?.[0] ?? raw, timeZone);
}

/** A course's assignment list on the school's Brightspace, by the course id. */
function courseListUrl(origin: string, courseId: string): string {
  return `${origin}/d2l/lms/dropbox/user/folders_list.d2l?ou=${courseId}`;
}

/** A course's quizzes list on the school's Brightspace, by the course id. */
function courseQuizListUrl(origin: string, courseId: string): string {
  return `${origin}/d2l/lms/quizzing/user/quizzes_list.d2l?ou=${courseId}`;
}

/**
 * Where a page that is not a list (home, a course's home, the course list) sends the bot next:
 * the assignment and quizzes lists of each course the page links to, or how to make them from a
 * course's id.
 */
function courseListsHint(document: Document, url: URL): string {
  const ids = new Set<string>();
  for (const link of document.querySelectorAll("a[href]")) {
    if (!URL.canParse(link.getAttribute("href") ?? "", url)) continue;
    const target = new URL(link.getAttribute("href") ?? "", url);
    const id = target.origin === url.origin && target.pathname.match(/^\/d2l\/home\/(\d+)$/)?.[1];
    if (id) ids.add(id);
  }
  if (!ids.size)
    return `A course's assignment list is ${courseListUrl(url.origin, "<course id>")} and its quizzes list is ${courseQuizListUrl(url.origin, "<course id>")}, with the id from its /d2l/home/<course id> address.`;
  const lists = [...ids].slice(0, 20).map((id) => courseListUrl(url.origin, id));
  const quizzes = [...ids].slice(0, 20).map((id) => courseQuizListUrl(url.origin, id));
  return `Assignment lists of the courses this page links to: ${lists.join(" ")} Their quizzes lists: ${quizzes.join(" ")}`;
}

/**
 * Reads a Brightspace course "Assignments" list: a table with one row per assignment (title
 * link, "Due on" text, submission state and score), or the course's "Quizzes" list, which is laid
 * out the same way with quizzes in place of assignments. Home, grades and submission pages are
 * refused because they show only part of the coursework.
 */
export function readBrightspace({
  document,
  url,
  timeZone,
}: PageParserInput): PageParserResult<AssignmentReading> {
  const readings: AssignmentReading[] = [];
  const warnings: string[] = [];

  // The course id is the "ou" parameter; every link we trust must carry the same one.
  const ou = url.searchParams.get("ou");
  const quizzes = BRIGHTSPACE_QUIZ_LIST_PATH.test(url.pathname);
  const table = document.querySelector(
    quizzes
      ? 'table[summary="List of quizzes for this course"]'
      : 'table[summary="List of assignments for this course"]',
  );
  if (
    url.protocol !== "https:" ||
    !/^\d+$/.test(ou ?? "") ||
    !(quizzes || BRIGHTSPACE_ASSIGNMENT_LIST_PATH.test(url.pathname)) ||
    !table
  ) {
    return {
      readings,
      warnings: [
        "Open your Brightspace course, then Assignments or Quizzes. Home, Grades, and submission pages are not assignment lists.",
        courseListsHint(document, url),
      ],
    };
  }

  // The course name is the navigation link that points at this course's home page.
  const courseLink = [...document.querySelectorAll("a.d2l-navigation-s-link[href]")].find(
    (link) => {
      const target = new URL(link.getAttribute("href") ?? "", url);
      return target.origin === url.origin && target.pathname === `/d2l/home/${ou}`;
    },
  );
  const courseName = text(courseLink);
  if (!courseName) {
    return {
      readings,
      warnings: [
        "The Brightspace course name could not be read. Reload the course Assignments page.",
      ],
    };
  }
  const course = courseFields(courseName);

  const seen = new Set<string>();
  let unreadableDates = 0;
  let skipped = 0;

  for (const row of table.querySelectorAll("tr")) {
    const header = row.querySelector('th[scope="row"]');
    // A category header spans the table and names a group of assignments, not one.
    if (!header || header.hasAttribute("colspan")) continue;

    // Open assignments have a submit link; closed ones show a plain title. A quiz's own link
    // carries its "qi" id.
    const link = header.querySelector(
      quizzes ? 'a[href*="qi="]' : 'a[href*="folder_submit_files.d2l"]',
    );
    // The assignment id is the "db" parameter (a quiz's, "qi") of any link in the row.
    const idLink = link ?? row.querySelector(quizzes ? 'a[href*="qi="]' : 'a[href*="db="]');
    const name = link ?? header.querySelector(".d2l-foldername");
    // Without a folder name or an assignment link, the row is not an assignment.
    if (!name && !idLink) continue;
    const title = text(name ?? header.querySelector("strong"));
    if (!title) {
      skipped++;
      continue;
    }

    const target = idLink ? new URL(idLink.getAttribute("href") ?? "", url) : undefined;
    const id = target?.searchParams.get(quizzes ? "qi" : "db") ?? undefined;
    // Skip rows linking to another site, another course, or without a numeric id.
    if (
      target &&
      (target.origin !== url.origin ||
        target.searchParams.get("ou") !== ou ||
        !/^\d+$/.test(id ?? ""))
    ) {
      skipped++;
      continue;
    }

    const key = id ?? `title:${title.toLowerCase()}`;
    if (seen.has(key)) continue;
    seen.add(key);

    // Only "Due on ..." is a deadline; "Available until ..." is not.
    const dates = [...header.querySelectorAll(".d2l-dates-text")].map(text).join(" ");
    const dueText = dates.match(DUE_PART)?.[0];
    const dueAt = dueText ? brightspaceDate(dueText, timeZone) : undefined;
    // A date in wording this reader doesn't know (another language) may be the deadline too.
    const unknownWording =
      !dueText && /\b\d{4}\b/.test(dates) && !/\b(?:Starts?|Ends?|Available)\b/i.test(dates);
    if ((dueText && !dueAt) || unknownWording) unreadableDates++;
    // Dates that name no deadline (only when it is available) say it has no due date.
    const noDueDate = dates !== "" && !dueText && !unknownWording;

    // The second column says whether anything was submitted; a score alone can sit on an
    // unsubmitted assignment (a zero), so "Not Submitted" wins.
    const completion = text(row.children[1]);
    const { score, points } = parseScore(text(row.querySelector(".d2l-grades-score")));
    let status: AssignmentStatus = "unknown";
    if (
      /\b(?:not submitted|unsubmitted|no submissions?|not completed|incomplete)\b/i.test(completion)
    )
      status = "not_started";
    else if (score !== undefined) status = "graded";
    else if (/\b[1-9]\d*\s+submissions?\b|\bcompleted\b/i.test(completion)) status = "submitted";

    const assignmentUrl = target
      ? safeAssignmentUrl(target.href, "brightspace", url.origin)
      : undefined;
    readings.push({
      platform: "brightspace",
      ...(id ? { externalId: `${quizzes ? "quiz" : "assignment"}:${id}` } : {}),
      ...course,
      title,
      type: quizzes ? "quiz" : assignmentTypeFromTitle(title),
      ...(dueAt ? { dueAt } : noDueDate ? { dueAt: null } : {}),
      status,
      ...(score !== undefined ? { score } : {}),
      ...(points !== undefined ? { points } : {}),
      ...(assignmentUrl ? { url: assignmentUrl } : {}),
    });
  }

  warnings.push(...unreadableDeadlines(unreadableDates));
  if (skipped) warnings.push(`${skipped} unavailable assignment rows were skipped.`);
  // The pager is there even for a list that fits on one page.
  const pager = document.querySelector(
    quizzes ? 'select[name*="_sl_pg"]' : 'select[name^="gridFolders_sl_pg"]',
  );
  const paged = !!pager && pager.querySelectorAll("option").length > 1;
  if (paged) {
    warnings.push(
      "Only this page is read. For longer lists, choose 200 per page and read each remaining page.",
    );
  }
  if (!readings.length) warnings.push("No accessible assignments were found on this page.");
  return { readings, warnings, listFound: true, listComplete: !paged };
}
