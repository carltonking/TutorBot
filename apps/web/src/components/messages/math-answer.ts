/**
 * A typed answer as the chat shows it: text that looks like LaTeX is typeset as one formula,
 * and anything with its own $ delimiters or plain words is left alone.
 */
export function asMathAnswer(text: string): string {
  const trimmed = text.trim();
  if (!trimmed || trimmed.includes("$")) return trimmed;
  return /[\\^_{}]/.test(trimmed) ? `$${trimmed}$` : trimmed;
}

/** Whether text holds a $...$ formula, as opposed to a dollar amount such as "$5 and $10". */
export function hasMath(text: string): boolean {
  // As in Pandoc: the opening $ is followed by a non-space, and the closing $ follows a non-space
  // and is not followed by a digit. "$5 and $10" is two amounts; "$u=1$ to $u=10$" is math.
  return /\$(?=\S)[^$\n]*?\S\$(?!\d)/.test(text);
}
