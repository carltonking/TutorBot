import type { AssignmentStatus } from "@rakazo/contracts";
import type { AssignmentReading } from "@rakazo/core";
import { readCanvasJson } from "./canvas-json.js";
import { canvasType, embeddedEnv, lmsDate, ownPageLink } from "./lms-common.js";
import type { PageParserInput, PageParserResult } from "./page-dom.js";
import {
  courseFields,
  first,
  parseDate,
  parseScore,
  parseStatus,
  text,
  unreadableDeadlines,
} from "./page-dom.js";

/** The course pages Canvas lists coursework on: the assignments index and the student's grades. */
export const CANVAS_PAGE_PATH = /^\/courses\/(\d+)\/(assignments|grades)(?:\/\d+)?\/?$/;

const KIND_BY_PATH: Record<string, string> = {
  assignments: "assignment",
  quizzes: "quiz",
  discussion_topics: "discussion",
};

/**
 * A Canvas item link as its kind and id. Both templates link to /courses/1/assignments/2; the
 * grade summary links a student's own page, /courses/1/assignments/2/submissions/3, instead.
 */
function itemFromLink(href: string | null | undefined, page: URL) {
  if (!href || !URL.canParse(href, page.href)) return undefined;
  const match = new URL(href, page.href).pathname.match(
    /^\/courses\/\d+\/(assignments|quizzes|discussion_topics)\/(\d+)(?:\/|$)/,
  );
  return match
    ? { kind: KIND_BY_PATH[match[1] ?? ""] ?? "assignment", id: match[2] ?? "" }
    : undefined;
}

/** The course name from the breadcrumb, else from a title such as "Assignments: Sample course". */
function canvasCourseName(document: Document): string {
  const crumb = text(
    first(document, ["#breadcrumbs li:nth-child(2) a", "#breadcrumbs li:nth-child(2)"]),
  );
  if (crumb) return crumb;
  const title = document.title;
  return title.includes(": ") ? title.slice(title.lastIndexOf(": ") + 2).trim() : "";
}

type Course = ReturnType<typeof courseFields>;
type Part = { readings: AssignmentReading[]; unreadable: number; warnings: string[] };

/**
 * The assignments index. Source: `ui/features/assignment_index/jst/AssignmentListItem.handlebars`
 * (a `div#assignment_<id>.ig-row` holding `a.ig-title`, `.ig-type-icon i.icon-*`,
 * `.assignment-date-due[data-view=date-due]` and `.js-score`), the group wrapper
 * `AssignmentGroupListItem.handlebars`, and the score text of `_assignmentListItemScore.handlebars`
 * ("Not Yet Graded", "excused", "N points possible"). The due text is drawn by the React
 * `DateDue` component ("Due" then a "Dec 8 at 11:59pm" date, or "Multiple Dates"), whose markup is
 * not in the templates, so the whole cell text is read.
 */
function readIndex(
  { document, url, now, timeZone, locale }: PageParserInput,
  course: Course,
  courseId: string,
): Part {
  const readings: AssignmentReading[] = [];
  let unreadable = 0;
  const seen = new Set<string>();
  for (const row of document.querySelectorAll(".ig-row")) {
    const link = row.querySelector("a.ig-title");
    const title = text(link);
    // Group headers, placeholders and rows still loading have no title link.
    if (!title) continue;
    const item = itemFromLink(link?.getAttribute("href"), url);
    const rowId = row.getAttribute("id")?.match(/^assignment_(\d+)$/)?.[1];
    const externalId = item ? `${item.kind}:${item.id}` : rowId ? `assignment:${rowId}` : undefined;
    const key = externalId ?? `title:${title.toLowerCase()}`;
    if (seen.has(key)) continue;
    seen.add(key);

    const dueCell = row.querySelector('[data-view="date-due"], .assignment-date-due');
    const dueText = text(dueCell);
    const stamp = dueCell?.querySelector("time[datetime]")?.getAttribute("datetime");
    const dueAt = (stamp ? parseDate(stamp) : undefined) ?? lmsDate(dueText, now, timeZone, locale);
    // "Multiple Dates" and an empty cell have no digits; a date this reader can't read has.
    if (!dueAt && /\d/.test(dueText)) unreadable++;

    const scoreText = text(row.querySelector(".js-score"));
    const graded = parseScore(scoreText.replace(/\s*pts?\b/i, ""));
    const points =
      graded.points ??
      Number(scoreText.match(/(\d+(?:\.\d+)?)\s*(?:pts?|points possible)\b/i)?.[1]);
    // The "No Submission" label sits in a tooltip attribute, not in the text.
    const noSubmission = row.querySelector(
      '.js-score [title="No Submission"], .js-score [data-tooltip]',
    );
    const status: AssignmentStatus = /\bexcused\b/i.test(scoreText)
      ? "excused"
      : graded.score !== undefined
        ? "graded"
        : /\bnot yet graded\b/i.test(text(row.querySelector(".js-score .non-screenreader")))
          ? "submitted"
          : noSubmission
            ? "not_started"
            : "unknown";
    const href = ownPageLink(link?.getAttribute("href"), url);
    readings.push({
      platform: "canvas",
      ...(externalId ? { externalId } : {}),
      ...course,
      title,
      type: canvasType(title, item?.kind, row.querySelector(".ig-type-icon i")?.className ?? ""),
      ...(dueAt ? { dueAt } : {}),
      status,
      ...(graded.score !== undefined ? { score: graded.score } : {}),
      ...(Number.isFinite(points) ? { points } : {}),
      ...(href ? { url: href } : {}),
    });
  }
  const warnings: string[] = [];
  if (!readings.length && document.querySelector(".ig-list, .assignment_group")) {
    warnings.push("The list may still be loading. Reload the Assignments page.");
  }
  if (readings.some((reading) => reading.status === "unknown")) {
    // The list shows no submission state for most rows; the course's JSON has every one.
    warnings.push(
      `Full data with submission status: open ${url.origin}/api/v1/courses/${courseId}/assignments?include[]=submission&per_page=100 and sync that page.`,
    );
  }
  return { readings, unreadable, warnings };
}

/**
 * What the grade summary embeds in ENV. Source: `app/controllers/gradebooks_controller.rb`
 * (`load_grade_summary_data`): `submissions` is one hash per submission with `assignment_id`,
 * `excused`, `score`, `workflow_state`, `submission_type` and `assignment_url` (no late or missing
 * flag); `assignment_groups[].assignments[]` has `id`, `submission_types`, `points_possible`,
 * `due_at`, `omit_from_final_grade` and `muted`.
 */
function envFacts(document: Document) {
  const env = embeddedEnv(document);
  const submissions = new Map<string, Record<string, unknown>>();
  const assignments = new Map<string, Record<string, unknown>>();
  const records = (value: unknown): Record<string, unknown>[] =>
    Array.isArray(value)
      ? value.filter(
          (entry): entry is Record<string, unknown> => !!entry && typeof entry === "object",
        )
      : [];
  for (const submission of records(env?.submissions)) {
    submissions.set(String(submission.assignment_id), submission);
  }
  for (const group of records(env?.assignment_groups)) {
    for (const assignment of records(group.assignments)) {
      assignments.set(String(assignment.id), assignment);
    }
  }
  return { submissions, assignments };
}

function envStatus(submission: Record<string, unknown> | undefined): AssignmentStatus | undefined {
  if (!submission) return undefined;
  if (submission.excused === true) return "excused";
  switch (submission.workflow_state) {
    case "graded":
      return "graded";
    case "submitted":
    case "pending_review":
      return "submitted";
    case "unsubmitted":
      return "not_started";
    default:
      return undefined;
  }
}

/** The title cell's own text, without the group name Canvas prints under it. */
function stripContext(cell: Element): string {
  const copy = cell.cloneNode(true) as Element;
  for (const extra of copy.querySelectorAll(".context, .screenreader-only")) extra.remove();
  return copy.textContent?.replace(/\s+/g, " ").trim() ?? "";
}

/**
 * The student's grade summary. Source: `app/views/gradebooks/grade_summary.html.erb`:
 * `table#grades_summary`, one `tr#submission_<assignment id>` per assignment with `th.title`
 * (the link and a `.context` group name), `td.due` ("Dec 8 by 11:59pm"), `td.submitted`,
 * `td.status` (an empty `.submission-missing-pill`, `-late-pill` or `-extended-pill`) and
 * `td.assignment_score` (the score, then "/ points"; the helper prints "-" for none and "EX" for
 * excused). Total rows have no `submission_` id and are skipped by that.
 */
function readGrades(
  { document, url, now, timeZone, locale }: PageParserInput,
  course: Course,
): Part {
  const readings: AssignmentReading[] = [];
  let unreadable = 0;
  const facts = envFacts(document);
  for (const row of document.querySelectorAll('tr[id^="submission_"]')) {
    const id = row.getAttribute("id")?.match(/^submission_(\d+)$/)?.[1];
    if (!id) continue;
    const titleCell = row.querySelector("th.title");
    const link = titleCell?.querySelector("a");
    const title = text(link) || (titleCell ? stripContext(titleCell) : "");
    if (!title) continue;
    const assignment = facts.assignments.get(id);
    const submission = facts.submissions.get(id);

    const dueText = text(row.querySelector("td.due"));
    const envDue =
      typeof assignment?.due_at === "string" ? parseDate(assignment.due_at) : undefined;
    const dueAt = envDue ?? lmsDate(dueText, now, timeZone, locale);
    if (!dueAt && /\d/.test(dueText)) unreadable++;

    const scoreCell = row.querySelector("td.assignment_score")?.cloneNode(true) as
      | Element
      | undefined;
    // The grade cell starts with a tooltip and screen reader text before the grade itself.
    for (const hidden of scoreCell?.querySelectorAll(".tooltip_text, .screenreader-only") ?? [])
      hidden.remove();
    const scoreText = text(scoreCell);
    const excused = /^EX\b/.test(scoreText) || submission?.excused === true;
    const parsed = parseScore(scoreText);
    const whole = scoreText.match(/^\s*(\d+(?:\.\d+)?)/);
    const score = excused ? undefined : (parsed.score ?? (whole ? Number(whole[1]) : undefined));
    const points = parsed.points ?? Number(scoreText.match(/\/\s*(\d+(?:\.\d+)?)/)?.[1]);

    const pills = row.querySelector("td.status")?.innerHTML ?? "";
    // A late pill marks work handed in late, so it stays submitted.
    const fromPage: AssignmentStatus = excused
      ? "excused"
      : score !== undefined
        ? "graded"
        : pills.includes("submission-missing-pill")
          ? "missing"
          : pills.includes("submission-late-pill") || pills.includes("submission-extended-pill")
            ? "submitted"
            : row.querySelector("td.submitted")?.textContent?.trim()
              ? "submitted"
              : parseStatus(text(row.querySelector("td.status")));
    const status = pills.includes("submission-missing-pill")
      ? "missing"
      : (envStatus(submission) ?? fromPage);

    const item = itemFromLink(link?.getAttribute("href"), url);
    const href = ownPageLink(link?.getAttribute("href"), url);
    const types = Array.isArray(assignment?.submission_types)
      ? assignment.submission_types.map(String)
      : [];
    const kind = types.includes("online_quiz")
      ? "quiz"
      : types.includes("discussion_topic")
        ? "discussion"
        : item?.kind;
    readings.push({
      platform: "canvas",
      externalId: `${item?.kind ?? "assignment"}:${item?.id ?? id}`,
      ...course,
      title,
      type: canvasType(title, kind),
      ...(dueAt ? { dueAt } : {}),
      status,
      ...(score !== undefined ? { score } : {}),
      ...(score !== undefined && Number.isFinite(points) ? { points } : {}),
      ...(href ? { url: href } : {}),
    });
  }
  return { readings, unreadable, warnings: [] };
}

/**
 * Reads a Canvas page: the assignments index, the grades page, or one of the account's JSON
 * API addresses (see canvas-json.ts). Canvas shows dates with no year, so they are read in the
 * student's zone and placed within six months of today. The modules page is not read: it lists
 * the same assignments, quizzes and discussions the index does.
 */
export function readCanvas(page: PageParserInput): PageParserResult<AssignmentReading> {
  const { document, url } = page;
  if (url.pathname.startsWith("/api/v1/")) return readCanvasJson(page);
  const match = url.pathname.match(CANVAS_PAGE_PATH);
  if (!match) {
    return {
      readings: [],
      warnings: [
        "Open a Canvas course, then Assignments or Grades. Other pages are not coursework lists.",
      ],
    };
  }
  const name = canvasCourseName(document);
  if (!name) {
    return {
      readings: [],
      warnings: [
        `The Canvas course name could not be read. Reload the page, or open ${url.origin}/api/v1/courses/${match[1]}/assignments?include[]=submission&per_page=100 and sync that page.`,
      ],
    };
  }
  const course = courseFields(name);
  const { readings, unreadable, warnings } =
    match[2] === "grades" ? readGrades(page, course) : readIndex(page, course, match[1] ?? "");
  warnings.push(...unreadableDeadlines(unreadable));
  if (!readings.length && !warnings.length)
    warnings.push("No assignments were found on this page.");
  // An empty course counts as read once the list is there: the grade table, or the index's own
  // "No assignments in this group" text. An index with no rows and no such text may be unloaded.
  const listFound =
    match[2] === "grades"
      ? !!document.querySelector("table#grades_summary")
      : readings.length > 0 ||
        /No assignments in this group/i.test(document.body?.textContent ?? "");
  return { readings, warnings: warnings.slice(0, 20), listFound, listComplete: listFound };
}
