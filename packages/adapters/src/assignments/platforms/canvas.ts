import type { AssignmentStatus, AssignmentType } from "@rakazo/contracts";
import type { AssignmentReading } from "@rakazo/core";
import { assignmentTypeFromTitle } from "@rakazo/core";
import { embeddedEnv, lmsDate, ownPageLink } from "./lms-common.js";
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

/** A Canvas item link such as /courses/1/quizzes/5, as its kind and id. */
function itemFromLink(href: string | null | undefined, page: URL) {
  if (!href || !URL.canParse(href, page.href)) return undefined;
  const match = new URL(href, page.href).pathname.match(
    /^\/courses\/\d+\/(assignments|quizzes|discussion_topics)\/(\d+)$/,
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

function typeFor(title: string, kind: string | undefined, icon: string): AssignmentType {
  const byTitle = assignmentTypeFromTitle(title);
  if (kind === "discussion" || icon.includes("icon-discussion")) return "discussion";
  if (kind === "quiz" || icon.includes("icon-quiz")) return byTitle === "exam" ? "exam" : "quiz";
  return byTitle;
}

/** The first of these readings that is a date: the tooltip carries the year, the other text may not. */
function dueFrom(
  cell: Element,
  now: Date,
  timeZone: string,
): { dueAt?: string; unreadable: boolean } {
  const candidates = [
    cell.querySelector("[data-html-tooltip-title]")?.getAttribute("data-html-tooltip-title"),
    text(cell.querySelector(".screenreader-only")),
    text(cell),
  ].filter((value): value is string => Boolean(value));
  for (const candidate of candidates) {
    const dueAt = lmsDate(candidate.replace(/<[^>]*>/g, " "), now, timeZone);
    if (dueAt) return { dueAt, unreadable: false };
  }
  // "No Due Date" and "Multiple Due Dates" have no digits; a date this reader can't read has.
  return { unreadable: candidates.some((value) => /\d/.test(value)) };
}

function readIndex(
  { document, url, now, timeZone }: PageParserInput,
  course: ReturnType<typeof courseFields>,
) {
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

    const dueCell = row.querySelector(".assignment-date-due");
    const due = dueCell ? dueFrom(dueCell, now, timeZone) : { unreadable: false };
    if (due.unreadable) unreadable++;

    const scoreText = text(row.querySelector(".js-score"));
    const graded = parseScore(scoreText.replace(/\s*pts?\b/i, ""));
    const pointsOnly = scoreText.match(/(\d+(?:\.\d+)?)\s*(?:pts?|points possible)\b/i);
    const points = graded.points ?? (pointsOnly ? Number(pointsOnly[1]) : undefined);
    const href = ownPageLink(link?.getAttribute("href"), url);
    readings.push({
      platform: "canvas",
      ...(externalId ? { externalId } : {}),
      ...course,
      title,
      type: typeFor(title, item?.kind, row.querySelector(".ig-type-icon i")?.className ?? ""),
      ...(due.dueAt ? { dueAt: due.dueAt } : {}),
      status: graded.score === undefined ? "unknown" : "graded",
      ...(graded.score !== undefined ? { score: graded.score } : {}),
      ...(points !== undefined ? { points } : {}),
      ...(href ? { url: href } : {}),
    });
  }
  const loading = !readings.length && document.querySelector(".ig-list, .assignment_group");
  return {
    readings,
    unreadable,
    warnings: loading ? ["The list may still be loading. Reload the Assignments page."] : [],
  };
}

/** What the page's embedded ENV says about each submission and assignment, by assignment id. */
function envFacts(document: Document) {
  const env = embeddedEnv(document);
  const submissions = new Map<string, Record<string, unknown>>();
  const assignments = new Map<string, Record<string, unknown>>();
  const asRecords = (value: unknown): Record<string, unknown>[] =>
    Array.isArray(value)
      ? value.filter(
          (entry): entry is Record<string, unknown> => !!entry && typeof entry === "object",
        )
      : [];
  for (const submission of asRecords(env?.submissions)) {
    submissions.set(String(submission.assignment_id), submission);
  }
  for (const group of asRecords(env?.assignment_groups)) {
    for (const assignment of asRecords(group.assignments)) {
      assignments.set(String(assignment.id), assignment);
    }
  }
  return { submissions, assignments };
}

function envStatus(submission: Record<string, unknown> | undefined): AssignmentStatus | undefined {
  if (!submission) return undefined;
  if (submission.excused === true) return "graded";
  if (submission.missing === true) return "missing";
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

function readGrades(
  { document, url, now, timeZone }: PageParserInput,
  course: ReturnType<typeof courseFields>,
) {
  const readings: AssignmentReading[] = [];
  let unreadable = 0;
  const facts = envFacts(document);
  for (const row of document.querySelectorAll("tr.student_assignment")) {
    // Totals and group rows share the table but are not coursework.
    if (row.matches(".group_total, .final_grade, .grade_summary_total, .hidden")) continue;
    const id = row.getAttribute("id")?.match(/^submission_(\d+)$/)?.[1];
    const titleCell = row.querySelector("th.title");
    const link = titleCell?.querySelector("a");
    const title =
      text(link) || (titleCell ? stripContext(titleCell).replace(/\s+/g, " ").trim() : "");
    if (!title) continue;
    const assignment = id ? facts.assignments.get(id) : undefined;
    const submission = id ? facts.submissions.get(id) : undefined;

    const dueText = text(row.querySelector("td.due"));
    const envDue =
      typeof assignment?.due_at === "string" ? parseDate(assignment.due_at) : undefined;
    const dueAt = envDue ?? lmsDate(dueText, now, timeZone);
    if (!dueAt && /\d/.test(dueText)) unreadable++;

    const scoreCell = row.querySelector("td.assignment_score");
    const gradeText = text(scoreCell?.querySelector(".grade"));
    const excused = /excused/i.test(gradeText) || row.classList.contains("excused");
    const score = excused ? undefined : parseGradeNumber(gradeText);
    const possible = text(row.querySelector("td.possible, .points_possible")) || text(scoreCell);
    const points = Number(possible.match(/(?:\/\s*)?(\d+(?:\.\d+)?)\s*$/)?.[1]) || undefined;
    const pill = row.querySelector("td.status")?.innerHTML ?? "";
    const statusText = text(row.querySelector("td.status"));

    let status: AssignmentStatus =
      envStatus(submission) ??
      (excused || score !== undefined
        ? "graded"
        : /submission-missing-pill/.test(pill) || /\bmissing\b/i.test(statusText)
          ? "missing"
          : /submission-late-pill|submission-extended-pill/.test(pill) ||
              /\blate\b/i.test(statusText)
            ? "submitted"
            : parseStatus(statusText));
    if (score !== undefined && status !== "graded") status = "graded";

    const itemLink = itemFromLink(link?.getAttribute("href"), url);
    const href = ownPageLink(link?.getAttribute("href"), url);
    const externalId = itemLink
      ? `${itemLink.kind}:${itemLink.id}`
      : id
        ? `assignment:${id}`
        : undefined;
    const types = Array.isArray(assignment?.submission_types)
      ? assignment.submission_types.map(String)
      : [];
    const kind = types.includes("online_quiz")
      ? "quiz"
      : types.includes("discussion_topic")
        ? "discussion"
        : itemLink?.kind;
    readings.push({
      platform: "canvas",
      ...(externalId ? { externalId } : {}),
      ...course,
      title,
      type: typeFor(title, kind, ""),
      ...(dueAt ? { dueAt } : {}),
      status,
      ...(score !== undefined ? { score } : {}),
      ...(points !== undefined && score !== undefined ? { points } : {}),
      ...(href ? { url: href } : {}),
    });
  }
  return { readings, unreadable, warnings: [] as string[] };
}

/** The title cell's own text, without the group name Canvas prints under it. */
function stripContext(cell: Element): string {
  const copy = cell.cloneNode(true) as Element;
  for (const extra of copy.querySelectorAll(".context, .screenreader-only")) extra.remove();
  return copy.textContent ?? "";
}

function parseGradeNumber(raw: string): number | undefined {
  const match = raw.match(/^-?\d+(?:\.\d+)?/);
  return match ? Number(match[0]) : undefined;
}

/**
 * Reads a Canvas course page: the assignments index (its groups and rows, with the title link,
 * due text, points and any score) or the grades page (a server-rendered table with late and
 * missing marks, scores and the page's embedded data). Canvas shows dates with no year, so they
 * are read in the student's zone and placed within six months of today.
 */
export function readCanvas(page: PageParserInput): PageParserResult<AssignmentReading> {
  const { document, url } = page;
  const kind = url.pathname.match(CANVAS_PAGE_PATH)?.[2];
  if (!kind) {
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
      warnings: ["The Canvas course name could not be read. Reload the page."],
    };
  }
  const course = courseFields(name);
  const { readings, unreadable, warnings } =
    kind === "grades" ? readGrades(page, course) : readIndex(page, course);
  warnings.push(...unreadableDeadlines(unreadable));
  if (!readings.length && !warnings.length)
    warnings.push("No assignments were found on this page.");
  return { readings, warnings: warnings.slice(0, 20) };
}
