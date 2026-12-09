import type { ConceptProgress, CourseProgress } from "./teaching-progress.js";

const MAX_LISTED = 8;

function listed(concepts: readonly ConceptProgress[], withMisconception: boolean): string {
  const shown = concepts
    .slice(0, MAX_LISTED)
    .map((concept) =>
      withMisconception && concept.misconception
        ? `${concept.label} (last mistake: ${concept.misconception})`
        : concept.label,
    );
  const more = concepts.length - shown.length;
  return more > 0 ? `${shown.join("; ")}; and ${more} more` : shown.join("; ");
}

/** What the product holds the tutor to right now, for the turn data. */
export function teachingStateText(state: { owed?: string; teachFirst: boolean }): string {
  return [
    state.owed ? `Before you ask anything new: ${state.owed}` : "",
    state.teachFirst ? "The learner wants each concept taught before any question on it." : "",
  ]
    .filter(Boolean)
    .join("\n");
}

/** What the tutor's recorded answers say about this learner, for the turn data. */
export function courseProgressText(progress: CourseProgress): string | undefined {
  const lines = [
    progress.due.length ? `Due for review: ${listed(progress.due, true)}.` : "",
    progress.learning.length ? `Still learning: ${listed(progress.learning, true)}.` : "",
    progress.untried.length ? `Taught, not yet practiced: ${listed(progress.untried, false)}.` : "",
    progress.secure.length ? `Secure: ${listed(progress.secure, false)}.` : "",
  ].filter(Boolean);
  return lines.length ? lines.join("\n") : undefined;
}
