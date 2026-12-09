import type { AssignmentStatus, AssignmentType } from "@rakazo/contracts";
import type { AssignmentReading } from "@rakazo/core";
import { assignmentTypeFromTitle } from "@rakazo/core";
import { dayIn, lmsDate, ownPageLink } from "./lms-common.js";
import type { PageParserInput, PageParserResult } from "./page-dom.js";
import {
  courseFields,
  first,
  hour24,
  parseScore,
  parseStatus,
  text,
  unreadableDeadlines,
  zonedWallTime,
} from "./page-dom.js";

/** The assignment index of a course. */
export const MOODLE_ASSIGN_INDEX_PATH = /\/mod\/assign\/index\.php$/;

type Course = ReturnType<typeof courseFields>;
type Part = { readings: AssignmentReading[]; unreadable: number; warnings: string[] };

/** The activity's id (the course module id), which every Moodle link to it carries as `id`. */
function moduleLink(href: string | null | undefined, page: URL) {
  if (!href || !URL.canParse(href, page.href)) return undefined;
  const target = new URL(href, page.href);
  const match = target.pathname.match(/\/mod\/(\w+)\/view\.php$/);
  const id = target.searchParams.get("id");
  return match && id && /^\d+$/.test(id) ? { module: match[1] ?? "", id } : undefined;
}

function viewLink(href: string | null | undefined, page: URL): string | undefined {
  return moduleLink(href, page) ? ownPageLink(href, page, ["id"]) : undefined;
}

function moodleType(title: string, module: string): AssignmentType {
  if (module === "quiz") return /exam|final|midterm/i.test(title) ? "exam" : "quiz";
  if (module === "forum") return "discussion";
  return assignmentTypeFromTitle(title);
}

/** The course's name: the breadcrumb link to the course, the page header, then the title. */
function moodleCourseName(document: Document): string {
  const crumb = text(document.querySelector('.breadcrumb a[href*="/course/view.php"]'));
  if (crumb) return crumb;
  const header = text(first(document, [".page-header-headings h1", "#page-header h1"]));
  if (header) return header;
  const title = document.title;
  return title.includes(": ") ? title.slice(0, title.indexOf(": ")).trim() : "";
}

/** Status words Moodle shows in the Submission column ("Submitted for grading", "No submission"). */
function submissionStatus(raw: string): AssignmentStatus {
  if (/\bdraft\b/i.test(raw)) return "in_progress";
  return parseStatus(raw);
}

/** `mod/assign/index.php`: one table row per assignment; the cells are read by position after the link. */
function readAssignIndex({ document, url, now, timeZone }: PageParserInput, course: Course): Part {
  const readings: AssignmentReading[] = [];
  let unreadable = 0;
  const seen = new Set<string>();
  for (const row of document.querySelectorAll("table.generaltable tr")) {
    // Section headings and dividers have no activity link.
    const link = row.querySelector('a[href*="/mod/assign/view.php"]');
    const found = moduleLink(link?.getAttribute("href"), url);
    const title = text(link);
    if (!link || !found || !title || seen.has(found.id)) continue;
    seen.add(found.id);
    const cells = [...row.children];
    const at = cells.findIndex((cell) => cell.contains(link));
    const dueText = text(cells[at + 1]);
    const dueAt = lmsDate(dueText, now, timeZone);
    if (!dueAt && /\d/.test(dueText)) unreadable++;
    const gradeText = text(cells[at + 3]);
    const { score, points } = parseScore(gradeText);
    const href = viewLink(link.getAttribute("href"), url);
    const submission = submissionStatus(text(cells[at + 2]));
    const status: AssignmentStatus =
      score !== undefined
        ? "graded"
        : submission === "unknown" && gradeText
          ? "graded"
          : submission;
    readings.push({
      platform: "moodle",
      externalId: `cm:${found.id}`,
      ...course,
      title,
      type: moodleType(title, "assign"),
      ...(dueAt ? { dueAt } : {}),
      status,
      ...(score !== undefined ? { score } : {}),
      ...(points !== undefined ? { points } : {}),
      ...(href ? { url: href } : {}),
    });
  }
  return { readings, unreadable, warnings: [] };
}

/** A course page: each assignment, quiz or forum with a "Due:" or "Closes:" line under its name. */
function readCoursePage({ document, url, now, timeZone }: PageParserInput, course: Course): Part {
  const readings: AssignmentReading[] = [];
  let unreadable = 0;
  for (const activity of document.querySelectorAll("li.activity")) {
    const module =
      [...activity.classList].find((name) => name.startsWith("modtype_"))?.slice(8) ?? "";
    if (!["assign", "quiz", "forum"].includes(module)) continue;
    const link = first(activity, [".activityname a", "a.aalink"]);
    const found = moduleLink(link?.getAttribute("href"), url);
    // The link text can end in a hidden type label ("Assignment"); it is not part of the title.
    const title = text(
      link &&
        (() => {
          const copy = link.cloneNode(true) as Element;
          for (const hidden of copy.querySelectorAll(".accesshide, .sr-only")) hidden.remove();
          return copy;
        })(),
    );
    if (!found || !title) continue;

    const dueLine = [
      ...activity.querySelectorAll('[data-region="activity-dates"] div, .activity-dates div'),
    ]
      .map(text)
      .find((line) => /^(?:Due|Closes)\b/i.test(line));
    // Without a deadline line there is nothing to track (a forum with no due date).
    if (!dueLine) continue;
    const dueAt = lmsDate(dueLine, now, timeZone);
    if (!dueAt) unreadable++;

    const completion = first(activity, ['[data-region="completion-info"]']);
    const toggle = completion?.querySelector("[data-toggletype]")?.getAttribute("data-toggletype");
    const label = text(completion);
    const status: AssignmentStatus =
      toggle === "manual:undo" || /^Done\b/i.test(label)
        ? "submitted"
        : toggle === "manual:mark-done" || /^To do\b/i.test(label)
          ? "not_started"
          : "unknown";
    const href = viewLink(link?.getAttribute("href"), url);
    readings.push({
      platform: "moodle",
      externalId: `cm:${found.id}`,
      ...course,
      title,
      type: moodleType(title, module),
      ...(dueAt ? { dueAt } : {}),
      status,
      ...(href ? { url: href } : {}),
    });
  }
  const warnings = url.searchParams.has("section")
    ? ["Only this section is read. Open the whole course page to read every section."]
    : [];
  return { readings, unreadable, warnings };
}

/** The timeline block: events grouped under a day heading, each with a time and its course. */
function readTimeline({ document, url, timeZone }: PageParserInput): Part {
  const readings: AssignmentReading[] = [];
  let unreadable = 0;
  let day: { year: number; month: number; day: number } | undefined;
  const nodes = document.querySelectorAll(
    '[data-region="event-list-content-date"], [data-region="event-list-item"]',
  );
  for (const node of nodes) {
    if (node.matches('[data-region="event-list-content-date"]')) {
      const stamp = Number(node.getAttribute("data-timestamp"));
      day =
        Number.isFinite(stamp) && stamp > 0 ? dayIn(new Date(stamp * 1000), timeZone) : undefined;
      continue;
    }
    const link = node.querySelector('a[href*="/mod/"]');
    const found = moduleLink(link?.getAttribute("href"), url);
    const name = text(link);
    // "X opens" and "X closes" events are not deadlines; only "is due" ones are kept.
    const title = name.replace(/\s+is due$/i, "");
    if (!found || !name || /\s(?:opens|opened|closes)$/i.test(name)) continue;
    const words = [...node.querySelectorAll("small, a")].map(text).join(" ");
    const clock = words.match(
      /\b(\d{1,2}):(\d{2})\s*([AaPp])\.?[Mm]\.?|\b([01]?\d|2[0-3]):([0-5]\d)\b/,
    );
    let dueAt: string | undefined;
    if (day && clock) {
      const hour = clock[3] ? hour24(Number(clock[1]), `${clock[3]}M`) : Number(clock[4]);
      const minute = Number(clock[2] ?? clock[5]);
      dueAt = hour === undefined ? undefined : zonedWallTime({ ...day, hour, minute }, timeZone);
    }
    if (!dueAt) unreadable++;
    const course =
      text(node.querySelector("small:not(.text-nowrap)")).split("·").pop()?.trim() ?? "";
    const href = viewLink(link?.getAttribute("href"), url);
    readings.push({
      platform: "moodle",
      externalId: `cm:${found.id}`,
      ...courseFields(course || "Moodle"),
      title,
      type: moodleType(title, found.module),
      ...(dueAt ? { dueAt } : {}),
      status: /\b(?:add submission|submit)\b/i.test(words) ? "not_started" : "unknown",
      ...(href ? { url: href } : {}),
    });
  }
  const more = document.querySelector('[data-action="more-events"]');
  return {
    readings,
    unreadable,
    warnings: more
      ? ["Only the events shown are read. Choose Show more activities to read the rest."]
      : [],
  };
}

/**
 * Reads a Moodle page: the course's assignment index (`mod/assign/index.php`), a course page
 * with its activities, or the Dashboard timeline block. Cells and lines are found by their
 * position and Moodle's own class and data attributes, not by the interface language.
 */
export function readMoodle(page: PageParserInput): PageParserResult<AssignmentReading> {
  const { document, url } = page;
  const isIndex = MOODLE_ASSIGN_INDEX_PATH.test(url.pathname);
  const timeline = document.querySelector(
    '[data-region="event-list-wrapper"], [data-region="timeline"]',
  );
  const isCourse = !isIndex && !!document.querySelector("li.activity");
  if (!isIndex && !isCourse && !timeline) {
    return {
      readings: [],
      warnings: [
        "Open a Moodle course page, a course's Assignments list, or the Dashboard timeline.",
      ],
    };
  }
  const name = isIndex || isCourse ? moodleCourseName(document) : "";
  if (!timeline || isIndex || isCourse) {
    if (!name) {
      return {
        readings: [],
        warnings: ["The Moodle course name could not be read. Reload the page."],
      };
    }
  }
  const part = isIndex
    ? readAssignIndex(page, courseFields(name))
    : isCourse
      ? readCoursePage(page, courseFields(name))
      : readTimeline(page);
  const warnings = [...part.warnings, ...unreadableDeadlines(part.unreadable)];
  if (!part.readings.length) warnings.push("No assignments were found on this page.");
  return { readings: part.readings, warnings: warnings.slice(0, 20) };
}
