import type { AssignmentStatus } from "@rakazo/contracts";
import type { AssignmentReading } from "@rakazo/core";
import { assignmentTypeFromTitle } from "@rakazo/core";
import type { PageParserInput, PageParserResult } from "./page-dom.js";
import {
  courseFields,
  hour24,
  parseDate,
  parseScore,
  safeAssignmentUrl,
  text,
  zonedWallTime,
} from "./page-dom.js";

/** The d2l pages that list a course's assignments. Every school hosts them on its own address. */
export const BRIGHTSPACE_ASSIGNMENT_LIST_PATH =
  /^\/d2l\/lms\/dropbox\/(?:user\/folders_list|dropbox)\.d2l$/;

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

/**
 * A Brightspace due date such as "Due on Oct 15, 2026 11:59 PM". The page shows wall-clock time
 * with no offset, so it is read in the given zone (daylight saving worked out per date).
 * Undefined for anything ambiguous or impossible.
 */
export function brightspaceDate(raw: string, timeZone: string): string | undefined {
  const value = raw.replace(/^Due on\s+/i, "").trim();
  // A date that already carries its own zone needs no guessing.
  const explicit = parseDate(value);
  if (explicit) return explicit;
  const match = value.match(/^([A-Za-z]+) (\d{1,2}), (\d{4}) (\d{1,2}):(\d{2})\s*(AM|PM)$/i);
  if (!match) return undefined;
  const month = MONTHS.indexOf((match[1] ?? "").slice(0, 3).toLowerCase());
  const hour = hour24(Number(match[4]), match[6] ?? "");
  if (month < 0 || hour === undefined) return undefined;
  return zonedWallTime(
    {
      year: Number(match[3]),
      month: month + 1,
      day: Number(match[2]),
      hour,
      minute: Number(match[5]),
    },
    timeZone,
  );
}

/**
 * Reads a Brightspace course "Assignments" list: a table with one row per assignment (title
 * link, "Due on" text, submission state and score). Home, grades and submission pages are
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
  const table = document.querySelector('table[summary="List of assignments for this course"]');
  if (
    url.protocol !== "https:" ||
    !/^\d+$/.test(ou ?? "") ||
    !BRIGHTSPACE_ASSIGNMENT_LIST_PATH.test(url.pathname) ||
    !table
  ) {
    return {
      readings,
      warnings: [
        "Open your Brightspace course, then Assignments. Home, Grades, Quizzes, and submission pages are not assignment lists.",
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
    if (!header) continue;

    // Open assignments have a submit link; closed ones show a plain title.
    const link = header.querySelector('a[href*="folder_submit_files.d2l"]');
    const title = text(
      link ?? header.querySelector(".d2l-foldername") ?? header.querySelector("strong"),
    );
    if (!title) {
      skipped++;
      continue;
    }

    // The assignment id is the "db" parameter of any link in the row.
    const idLink = link ?? row.querySelector('a[href*="db="]');
    const target = idLink ? new URL(idLink.getAttribute("href") ?? "", url) : undefined;
    const id = target?.searchParams.get("db") ?? undefined;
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
    const dueText = [...header.querySelectorAll(".d2l-dates-text")]
      .map(text)
      .find((value) => /^Due on\b/i.test(value));
    const dueAt = dueText ? brightspaceDate(dueText, timeZone) : undefined;
    if (dueText && !dueAt) unreadableDates++;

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
      ...(id ? { externalId: `assignment:${id}` } : {}),
      ...course,
      title,
      type: assignmentTypeFromTitle(title),
      ...(dueAt ? { dueAt } : {}),
      status,
      ...(score !== undefined ? { score } : {}),
      ...(points !== undefined ? { points } : {}),
      ...(assignmentUrl ? { url: assignmentUrl } : {}),
    });
  }

  if (unreadableDates) {
    warnings.push(
      `${unreadableDates} deadlines could not be read; check the time zone and date format.`,
    );
  }
  if (skipped) warnings.push(`${skipped} unavailable assignment rows were skipped.`);
  if (document.querySelector('select[name^="gridFolders_sl_pg"]')) {
    warnings.push(
      "Only this page is read. For longer lists, choose 200 per page and read each remaining page.",
    );
  }
  if (!readings.length) warnings.push("No accessible assignments were found on this page.");
  return { readings, warnings };
}
