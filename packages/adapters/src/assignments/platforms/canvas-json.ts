import type { AssignmentStatus } from "@rakazo/contracts";
import type { AssignmentReading } from "@rakazo/core";
import { withoutLinkSecrets } from "@rakazo/core";
import { canvasType, jsonBody, ownPageLink } from "./lms-common.js";
import type { PageParserInput, PageParserResult } from "./page-dom.js";
import { courseFields, parseDate } from "./page-dom.js";

type Json = Record<string, unknown>;

const isRecord = (value: unknown): value is Json =>
  !!value && typeof value === "object" && !Array.isArray(value);
const str = (value: unknown): string | undefined =>
  typeof value === "string" && value.trim() ? value.trim() : undefined;
const num = (value: unknown): number | undefined =>
  typeof value === "number" && Number.isFinite(value) ? value : undefined;
const id = (value: unknown): string | undefined =>
  typeof value === "number" || typeof value === "string" ? String(value) : undefined;

/** Canvas lists ten items a page unless `per_page` says otherwise. */
const DEFAULT_PER_PAGE = 10;

/**
 * What the submission object says. Source: the Canvas Submissions API (`workflow_state` is one of
 * submitted, unsubmitted, graded, pending_review; `late`, `missing`, `excused`, `score`).
 */
function submissionStatus(
  submission: unknown,
  submissionTypes: unknown = [],
): {
  status: AssignmentStatus;
  score?: number;
} {
  if (!isRecord(submission)) return { status: "unknown" };
  const score = num(submission.score);
  if (submission.excused === true) return { status: "excused" };
  if (submission.missing === true) return { status: "missing" };
  switch (submission.workflow_state) {
    case "graded":
      return { status: "graded", ...(score !== undefined ? { score } : {}) };
    case "submitted":
    case "pending_review":
      return { status: "submitted" };
    case "unsubmitted":
      // Work handed in on paper, or with nothing to hand in, is never submitted online.
      return Array.isArray(submissionTypes) &&
        submissionTypes.some((type) => type === "on_paper" || type === "none")
        ? { status: "unknown" }
        : { status: "not_started" };
    default:
      return { status: "unknown" };
  }
}

/** The kind and id Canvas pages link a quiz or discussion by, so JSON and page readings match. */
function kindAndId(assignment: Json): { kind: string; id: string } | undefined {
  const types = Array.isArray(assignment.submission_types) ? assignment.submission_types : [];
  const own = id(assignment.id);
  const quiz = id(assignment.quiz_id);
  const topic = isRecord(assignment.discussion_topic)
    ? id(assignment.discussion_topic.id)
    : undefined;
  if (assignment.is_quiz_assignment === true && quiz) return { kind: "quiz", id: quiz };
  if (types.includes("discussion_topic") && topic) return { kind: "discussion", id: topic };
  return own ? { kind: "assignment", id: own } : undefined;
}

/**
 * `GET /api/v1/courses/:id/assignments?include[]=submission` (Canvas Assignments API: `id`,
 * `name`, `due_at`, `points_possible`, `html_url`, `submission_types`, `is_quiz_assignment`,
 * `quiz_id`, `discussion_topic`, `submission`, `published`). The course's name is not in this
 * JSON, so the course is named by its id; the planner list carries `context_name`.
 */
function fromAssignments(items: unknown[], page: PageParserInput, courseId: string) {
  const readings: AssignmentReading[] = [];
  for (const item of items) {
    if (!isRecord(item)) continue;
    const title = str(item.name);
    const ref = kindAndId(item);
    if (!title || !ref || item.published === false) continue;
    const { status, score } = submissionStatus(item.submission, item.submission_types);
    const dueAt = parseDate(str(item.due_at));
    const points = num(item.points_possible);
    const href = ownPageLink(str(item.html_url), page.url);
    readings.push({
      platform: "canvas",
      externalId: `${ref.kind}:${ref.id}`,
      ...courseFields(`Canvas course ${courseId}`),
      title,
      type: canvasType(title, ref.kind),
      ...(dueAt ? { dueAt } : {}),
      status,
      ...(score !== undefined ? { score } : {}),
      ...(points !== undefined ? { points } : {}),
      ...(href ? { url: href } : {}),
    });
  }
  return readings;
}

const PLANNER_KINDS: Record<string, string> = {
  assignment: "assignment",
  quiz: "quiz",
  discussion_topic: "discussion",
};

/**
 * `GET /api/v1/planner/items` (Canvas Planner API: `plannable_type`, `plannable_id`, `plannable`
 * with the title, due date and points, `submissions` with excused, graded, late, missing and
 * needs_grading, `html_url`, `course_id`). Notes, calendar events, announcements and pages are
 * not coursework and are skipped.
 */
function fromPlanner(items: unknown[], page: PageParserInput) {
  const readings: AssignmentReading[] = [];
  for (const item of items) {
    if (!isRecord(item)) continue;
    const kind = PLANNER_KINDS[str(item.plannable_type) ?? ""];
    const plannable = isRecord(item.plannable) ? item.plannable : {};
    const plannableId = id(item.plannable_id);
    const title = str(plannable.title) ?? str(plannable.name);
    if (!kind || !plannableId || !title) continue;
    const marks = isRecord(item.submissions) ? item.submissions : {};
    const override = isRecord(item.planner_override) ? item.planner_override : {};
    const status: AssignmentStatus =
      marks.excused === true
        ? "excused"
        : marks.graded === true
          ? "graded"
          : marks.missing === true
            ? "missing"
            : marks.needs_grading === true || override.marked_complete === true
              ? "submitted"
              : "unknown";
    const dueAt = parseDate(str(plannable.due_at) ?? str(item.plannable_date));
    const points = num(plannable.points_possible);
    const href = ownPageLink(str(item.html_url), page.url);
    readings.push({
      platform: "canvas",
      externalId: `${kind}:${plannableId}`,
      ...courseFields(str(item.context_name) ?? `Canvas course ${id(item.course_id) ?? ""}`.trim()),
      title,
      type: canvasType(title, kind),
      ...(dueAt ? { dueAt } : {}),
      status,
      ...(points !== undefined ? { points } : {}),
      ...(href ? { url: href } : {}),
    });
  }
  return readings;
}

/**
 * `GET /api/v1/users/self/todo` (Canvas Users API: items with `type` "submitting" or "grading",
 * the `assignment`, `context_name`, `course_id`, `html_url`). Only "submitting" items are the
 * student's own work, and each is still to be handed in. The item's `ignore` addresses are
 * write actions and are never read.
 */
function fromTodo(items: unknown[], page: PageParserInput) {
  const readings: AssignmentReading[] = [];
  for (const item of items) {
    if (!isRecord(item) || item.type !== "submitting" || !isRecord(item.assignment)) continue;
    const assignment = item.assignment;
    const title = str(assignment.name);
    const ref = kindAndId(assignment);
    if (!title || !ref) continue;
    const dueAt = parseDate(str(assignment.due_at));
    const points = num(assignment.points_possible);
    const href = ownPageLink(str(assignment.html_url) ?? str(item.html_url), page.url);
    readings.push({
      platform: "canvas",
      externalId: `${ref.kind}:${ref.id}`,
      ...courseFields(
        str(item.context_name) ??
          `Canvas course ${id(item.course_id) ?? id(assignment.course_id) ?? ""}`.trim(),
      ),
      title,
      type: canvasType(title, ref.kind),
      ...(dueAt ? { dueAt } : {}),
      status: "not_started",
      ...(points !== undefined ? { points } : {}),
      ...(href ? { url: href } : {}),
    });
  }
  return readings;
}

/**
 * Reads the JSON a signed-in browser shows for a Canvas API address. It only parses the page
 * already loaded; no address is built or followed except as advice in a warning.
 */
export function readCanvasJson(page: PageParserInput): PageParserResult<AssignmentReading> {
  const { document, url } = page;
  const { value, error } = jsonBody(document);
  if (error || !Array.isArray(value)) {
    return {
      readings: [],
      warnings: [error ?? "The page is not a Canvas list. Open one of the course's assignments."],
    };
  }
  const courseId = url.pathname.match(/^\/api\/v1\/courses\/(\d+)\/assignments\/?$/)?.[1];
  let readings: AssignmentReading[];
  if (courseId) readings = fromAssignments(value, page, courseId);
  else if (/^\/api\/v1\/planner\/items\/?$/.test(url.pathname)) readings = fromPlanner(value, page);
  else if (/^\/api\/v1\/users\/self\/todo\/?$/.test(url.pathname)) readings = fromTodo(value, page);
  else {
    return {
      readings: [],
      warnings: ["Only the course assignments, planner items and to-do lists are read."],
    };
  }

  const warnings: string[] = [];
  const perPage = Number(url.searchParams.get("per_page")) || DEFAULT_PER_PAGE;
  const more = value.length >= perPage;
  if (more) {
    // Never repeat a token the address carried back into the bot's view.
    const next = new URL(withoutLinkSecrets(url.href));
    next.searchParams.set("page", String(Number(url.searchParams.get("page") || 1) + 1));
    warnings.push(
      `Only this page of ${value.length} is read. Open ${next.href} and sync it for the rest.`,
    );
  }
  if (!readings.length) warnings.push("No assignments were found in this list.");
  const firstPage = Number(url.searchParams.get("page") || 1) === 1;
  // The planner and to-do lists leave work out by date; only a course's own list is whole.
  return { readings, warnings, listFound: true, listComplete: !!courseId && firstPage && !more };
}
