import type { AssignmentPlatformId, AssignmentStatus } from "@rakazo/contracts";
import type { AssignmentReading } from "@rakazo/core";
import { assignmentTypeFromTitle } from "@rakazo/core";
import type { PageParserInput, PageParserResult } from "./page-dom.js";
import { courseFields, first, parseDate, parseScore, text } from "./page-dom.js";

/**
 * Reads a Cengage learning path (MindTap or the older Cengage shell; both use the same markup).
 * Each activity is a button with an id like "activity-heading-123", with its date, status and
 * score in sibling elements named by the same id. Gradebook percentages, when the gradebook
 * frame is on the page, refresh the scores.
 */
export function readCengage(
  { document, url }: PageParserInput,
  platform: Extract<AssignmentPlatformId, "mindtap" | "cengage">,
): PageParserResult<AssignmentReading> {
  const readings: AssignmentReading[] = [];
  const warnings: string[] = [];

  const hasCourseId = Boolean(url.searchParams.get("deploymentId") || url.searchParams.get("nbId"));
  const courseName = text(first(document, ['[role="heading"][aria-level="1"]', "h1"]));
  if (!hasCourseId || !courseName) {
    return { readings, warnings: ["Open the MindTap learning path from your Cengage course."] };
  }
  const course = courseFields(courseName);

  for (const button of document.querySelectorAll('button[id^="activity-heading-"]')) {
    const externalId = button.id.replace("activity-heading-", "");
    const row = button.closest(".activity");
    if (!row) continue;

    const title = text(button);
    const dateText = text(document.getElementById(`activity-date-${externalId}`));
    const statusText = text(document.getElementById(`activity-status-${externalId}`));
    const scoreText = text(first(row, [".node-info__number"]));
    const { score, points } = parseScore(scoreText);

    // A zero on a closed activity nobody opened is not evidence of a submission.
    let status: AssignmentStatus = "unknown";
    // "Not submitted" / "Unsubmitted" must be checked before "submitted", which they contain.
    if (/\b(?:not submitted|unsubmitted|not started|closed|missing)\b/i.test(statusText)) {
      status = "not_started";
    } else if (/\bsubmitted\b/i.test(statusText)) {
      status = score !== undefined ? "graded" : "submitted";
    } else if (/progress/i.test(statusText)) {
      status = "in_progress";
    }

    // "Due Sep 20, 2026 @ 11:59 PM EDT" -> "Sep 20, 2026 at 11:59 PM EDT"
    const dueAt = parseDate(dateText.replace(/^Due\s*/, "").replace("@", "at"));
    readings.push({
      platform,
      externalId,
      ...course,
      title,
      type: assignmentTypeFromTitle(title),
      ...(dueAt ? { dueAt } : {}),
      status,
      ...(score !== undefined ? { score } : {}),
      ...(points !== undefined ? { points } : {}),
    });
  }

  // The gradebook lists the same activities with a percentage; join by exact title in this course.
  const normalize = (value: string) => value.trim().replace(/\s+/g, " ").toLowerCase();
  const gradeDocuments: Document[] = [document];
  const frame = document.querySelector<HTMLIFrameElement>('iframe[name="6_APPDOCK"]');
  try {
    if (frame?.contentDocument) gradeDocuments.push(frame.contentDocument);
  } catch {
    // A frame on another origin cannot be read; the learning-path scores are used instead.
  }
  // Group readings by title once, so a long gradebook is not compared against every activity
  // (that was quadratic: 10,000 rows took minutes).
  const byTitle = new Map<string, AssignmentReading[]>();
  for (const reading of readings) {
    const key = normalize(reading.title);
    const group = byTitle.get(key);
    if (group) group.push(reading);
    else byTitle.set(key, [reading]);
  }
  let gradebookRead = false;
  for (const gradeDocument of gradeDocuments) {
    for (const row of gradeDocument.querySelectorAll(".ag-row")) {
      const title = text(row.querySelector(".activity-name-button"));
      if (!title) continue;
      gradebookRead = true;
      const percent = text(row.querySelector('[colid="score"]')).match(/^(\d+(?:\.\d+)?)\s*%$/);
      if (!percent) continue;
      // Skip titles that match no activity or more than one, rather than guess.
      const matches = byTitle.get(normalize(title)) ?? [];
      if (matches.length !== 1) continue;
      const reading = matches[0];
      if (!reading) continue;
      if (reading.points) reading.score = (Number(percent[1]) * reading.points) / 100;
      // An attempt count above zero means the student really did the work.
      const attempts = text(row.querySelector('[colid="submissions"]'));
      if (/^\d+$/.test(attempts) && Number(attempts) > 0) reading.status = "graded";
    }
  }
  if (!gradebookRead) {
    warnings.push(
      "The MindTap gradebook was unavailable; only scores shown on the learning path were read.",
    );
  }

  const collapsed = document.querySelectorAll(
    '[id^="topic-heading-"][role="button"][aria-expanded="false"]',
  ).length;
  if (collapsed)
    warnings.push(`${collapsed} folders are collapsed; expand folders to include all coursework.`);
  if (!readings.length) warnings.push("Open Outline View and expand your activity folders.");
  return { readings, warnings };
}
