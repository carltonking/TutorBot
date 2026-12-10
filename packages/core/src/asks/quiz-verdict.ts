/** Words a tutor's feedback may open with that the verdict card's own title already says. */
const RIGHT = /^\s*(?:correct|right)(?:\s*[.:;,!–—-]+\s*|\s*$)/i;
const WRONG = /^\s*(?:not quite|incorrect|wrong)(?:\s*[.:;,!–—-]+\s*|\s*$)/i;

/**
 * A quiz verdict's feedback without an opening that repeats its title ("Correct: the factor
 * is..." under "Correct."). A corrected verdict's title says neither, so its feedback is kept.
 */
export function quizVerdictFeedback(verdict: {
  correct: boolean;
  explanation: string;
  corrected?: true;
}): string {
  const { explanation } = verdict;
  if (verdict.corrected) return explanation.trim();
  const rest = explanation.replace(verdict.correct ? RIGHT : WRONG, "");
  if (rest === explanation) return explanation.trim();
  return rest.charAt(0).toUpperCase() + rest.slice(1).trim();
}
