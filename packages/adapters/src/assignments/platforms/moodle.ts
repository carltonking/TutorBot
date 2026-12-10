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

/**
 * `mod/assign/index.php`. Source: `render_assign_course_index_summary` in
 * `mod/assign/classes/output/renderer.php`: a plain `html_table` whose rows are
 * [section name,] link to `/mod/assign/view.php?id=`, `userdate(timedue)` or "-", the submission
 * info, and the grade info; a new section adds an "hr" divider row. The cells are read by position
 * after the link, so the page language does not matter.
 */
function readAssignIndex(
  { document, url, now, timeZone, locale }: PageParserInput,
  course: Course,
): Part {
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
    const dueAt = lmsDate(dueText, now, timeZone, locale);
    if (!dueAt && /\d/.test(dueText)) unreadable++;
    const gradeText = text(cells[at + 3]);
    const { score, points } = parseScore(gradeText);
    const href = viewLink(link.getAttribute("href"), url);
    const submission = submissionStatus(text(cells[at + 2]));
    const status: AssignmentStatus =
      score !== undefined || (submission === "unknown" && /\d/.test(gradeText))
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

/**
 * A course page. Source: `course/format/templates/local/content/section/cmitem.mustache`
 * (`li.activity.modtype_<module>[data-for=cmitem][data-id]`), `cm/cmname.mustache` (the
 * `a.aalink` around `.instancename`), `core_course/activity_date.mustache` (inside
 * `[data-region=activity-dates]`, one `<div><strong>Due:</strong> date</div>` per date) and
 * `core_course/completion_manual.mustache` (a `data-toggletype` of `manual:undo` for done and
 * `manual:mark-done` for not done). The "Done:" and "To do:" badges of automatic completion are
 * read by their text, which is not checked against a template.
 */
function readCoursePage(
  { document, url, now, timeZone, locale }: PageParserInput,
  course: Course,
): Part {
  const readings: AssignmentReading[] = [];
  let unreadable = 0;
  for (const activity of document.querySelectorAll("li.activity")) {
    const module =
      [...activity.classList].find((name) => name.startsWith("modtype_"))?.slice(8) ?? "";
    if (!["assign", "quiz", "forum"].includes(module)) continue;
    const link = first(activity, ["a.aalink", ".activityname a"]);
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
    const dueAt = lmsDate(dueLine, now, timeZone, locale);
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

/**
 * The Dashboard timeline block. Source: `blocks/timeline/templates/event-list-content.mustache`
 * (a `[data-region=event-list-content-date][data-timestamp]` day heading), `event-list-item.mustache`
 * (`[data-region=event-list-item]` with the name link in `h5.event-name`, the time in
 * `small.text-nowrap` and the course in `small.mb-0`) and `view.mustache`
 * (`[data-region=timeline-view]`). The "Show more activities" button is built by the block's
 * script, so it is found by its `data-action` or its words, neither checked against a template.
 */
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
    // "X opens" and "X closes" events are not deadlines; only "is due" ones are kept. Moodle 4
    // and later put the event in the link's title and the line under it, not the link text.
    const event = [name, link?.getAttribute("title") ?? "", text(node.querySelector("small.mb-0"))];
    const title = name.replace(/\s+is due$/i, "");
    if (!found || !name || event.some((words) => /\b(?:opens|opened|closes|closed)\b/i.test(words)))
      continue;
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
    // "Assignment is due · Intro to Biology": the course follows the event words.
    const course = text(node.querySelector("small.mb-0")).split(" · ").at(-1) ?? "";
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
  const more =
    document.querySelector('[data-action="more-events"]') ??
    [...document.querySelectorAll("button")].find((button) => /show more/i.test(text(button)));
  return {
    readings,
    unreadable,
    warnings: more
      ? ["Only the events shown are read. Choose Show more activities to read the rest."]
      : [],
  };
}

/** Moodle 5.0's course activities overview, where `mod/assign/index.php` now redirects. */
export const MOODLE_OVERVIEW_PATH = /\/course\/overview\.php$/;

/** The overview columns every activity type has; any other column of an assignment is a grade. */
const OVERVIEW_COLUMNS = new Set([
  "name",
  "duedate",
  "completion",
  "submissions",
  "submissionstatus",
  "actions",
]);

/**
 * Moodle 5.0's `course/overview.php`. Sources, MOODLE_500_STABLE: the page renders
 * `core_courseformat/local/overview/overviewpage`, one collapsible section per activity type with
 * the id `<modname>_overview`, whose table loads when the section opens (or is preloaded for
 * `expand[]=<modname>`); `overviewtable.mustache` draws `tr[data-mdl-overview-cmid]` rows of
 * `td[data-mdl-overview-item][data-mdl-overview-value]` cells; `activityname.mustache` puts the
 * `a.activityname` link in the `name` cell. `mod_assign\courseformat\overview` gives `duedate`
 * the Unix due time as its value (none, shown "-", when there is no due date) and
 * `submissionstatus` the student's status words; `activityoverviewbase::get_grades_overviews`
 * adds one column per grade item, keyed by its name, valued with the final grade or "-".
 */
function readOverview(
  { document, url }: PageParserInput,
  course: Course,
): Part & { read: boolean } {
  const section = document.getElementById("assign_overview");
  const rows = section ? [...section.querySelectorAll("tr[data-mdl-overview-cmid]")] : [];
  const readings: AssignmentReading[] = [];
  for (const row of rows) {
    const cell = (key: string) => row.querySelector(`td[data-mdl-overview-item="${key}"]`);
    const link = cell("name")?.querySelector("a.activityname");
    const found = moduleLink(link?.getAttribute("href"), url);
    const title = text(link);
    if (!found || !title) continue;
    const due = cell("duedate");
    const seconds = Number(due?.getAttribute("data-mdl-overview-value"));
    const dueAt =
      Number.isFinite(seconds) && seconds > 0
        ? new Date(seconds * 1000).toISOString()
        : due && text(due) === "-"
          ? null
          : undefined;
    const grade = [...row.querySelectorAll("td[data-mdl-overview-item]")]
      .filter((td) => !OVERVIEW_COLUMNS.has(td.getAttribute("data-mdl-overview-item") ?? ""))
      .map((td) => Number.parseFloat(td.getAttribute("data-mdl-overview-value") ?? ""))
      .find(Number.isFinite);
    const status: AssignmentStatus =
      grade !== undefined ? "graded" : submissionStatus(text(cell("submissionstatus")));
    const href = viewLink(link?.getAttribute("href"), url);
    readings.push({
      platform: "moodle",
      externalId: `cm:${found.id}`,
      ...course,
      title,
      type: moodleType(title, "assign"),
      ...(dueAt !== undefined ? { dueAt } : {}),
      status,
      ...(grade !== undefined ? { score: grade } : {}),
      ...(href ? { url: href } : {}),
    });
  }
  const read = !!section?.querySelector("table.course-overview-table");
  const courseId = url.searchParams.get("id");
  const expanded = `${url.origin}/course/overview.php?id=${courseId}&expand[]=assign`;
  const warnings = read
    ? []
    : section
      ? ["The Assignments list is still loading. Call sync_assignments_page on it again."]
      : [`Open ${expanded} and call sync_assignments_page on it to read the assignments.`];
  return { readings, unreadable: 0, warnings, read };
}

/**
 * Reads a Moodle page: the course's assignment index (`mod/assign/index.php`), Moodle 5.0's
 * course activities overview, a course page with its activities, or the Dashboard timeline
 * block. Cells and lines are found by their position and Moodle's own class and data attributes,
 * not by the interface language.
 */
export function readMoodle(page: PageParserInput): PageParserResult<AssignmentReading> {
  const { document, url } = page;
  if (MOODLE_OVERVIEW_PATH.test(url.pathname)) {
    const name = moodleCourseName(document);
    if (!name) {
      return {
        readings: [],
        warnings: ["The Moodle course name could not be read. Reload the page."],
      };
    }
    const { readings, warnings, read } = readOverview(page, courseFields(name));
    if (read && !readings.length) warnings.push("No assignments were found on this page.");
    return { readings, warnings, listFound: read, listComplete: read };
  }
  const isIndex = MOODLE_ASSIGN_INDEX_PATH.test(url.pathname);
  const timeline = document.querySelector(
    '[data-region="event-list-wrapper"], [data-region="timeline-view"], [data-region="timeline"]',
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
  return {
    readings: part.readings,
    warnings: warnings.slice(0, 20),
    listFound: true,
    listComplete: isIndex,
  };
}
