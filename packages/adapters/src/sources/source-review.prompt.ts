export interface SourceReviewOutline {
  id: string;
  name: string;
  size: { count: number; unit: "pages" | "sections" };
  /** One line per kept section; empty when the file has no outline. */
  text: string;
}

export interface SourceReviewChanges {
  added: ReadonlyArray<SourceReviewOutline>;
  removed: ReadonlyArray<{ name: string }>;
  failed: ReadonlyArray<{ name: string; error: string | null }>;
}

/** Characters of outlines one review shows; the files after that are listed by name. */
export const SOURCE_REVIEW_OUTLINE_CHARS = 24_000;
/** The most one file's outline takes, and the least it is cut to when many files arrive at once. */
export const SOURCE_OUTLINE_MAX_CHARS = 1_500;
const SOURCE_OUTLINE_MIN_CHARS = 500;

/** How much of the review's outline budget each of `count` new files may take. */
export function outlineCharsPerSource(count: number): number {
  return Math.min(
    SOURCE_OUTLINE_MAX_CHARS,
    Math.max(
      SOURCE_OUTLINE_MIN_CHARS,
      Math.floor(SOURCE_REVIEW_OUTLINE_CHARS / Math.max(count, 1)),
    ),
  );
}

const quoted = (name: string) => JSON.stringify(name);
const sizeOf = ({ count, unit }: SourceReviewOutline["size"]) =>
  count === 0 ? "" : `${count} ${count === 1 ? unit.slice(0, -1) : unit}`;

/**
 * The turn that has a bot fold changed course files into its notes, from their outlines. File
 * names are the owner's data.
 */
export function sourceReviewPrompt(changes: SourceReviewChanges): string {
  const outlined: string[] = [];
  const byName: string[] = [];
  let used = 0;
  let trimmed = false;
  for (const file of changes.added) {
    const size = sizeOf(file.size);
    const block = `${quoted(file.name)} (id ${file.id}${size && `, ${size}`})\n${file.text}`;
    if (file.text && used + block.length <= SOURCE_REVIEW_OUTLINE_CHARS) {
      outlined.push(block);
      used += block.length;
    } else {
      trimmed ||= file.text !== "";
      byName.push(`- ${quoted(file.name)}${size && ` (${size})`}`);
    }
  }
  const lists = [
    outlined.length > 0 && `New files, with an outline of each:\n\n${outlined.join("\n\n")}`,
    byName.length > 0 &&
      `${trimmed ? "Outlines were trimmed to keep this review short. New files listed by name only" : "New files with nothing to outline"}:\n${byName.join("\n")}`,
    changes.removed.length > 0 &&
      `Removed files:\n${changes.removed.map((file) => `- ${quoted(file.name)}`).join("\n")}`,
    changes.failed.length > 0 &&
      `Could not be read:\n${changes.failed.map((file) => `- ${quoted(file.name)}${file.error ? `: ${file.error}` : ""}`).join("\n")}`,
  ].filter(Boolean);
  return `The learner's course files changed. Review only the files listed here, working from the outlines: each line is a page, slide or section and its first line.

${lists.join("\n\n")}

Build or update the topic map in your memory notes from the outlines: each topic with the file name and its pages or slides, in course order, marking files that look like worked examples, practice problems or exams. Delete only the notes that cite a removed file; never the learner's progress or your "Learner knows" list. Do not read whole files: sources_read is off during this review and sources_search is limited, so read passages later, when teaching. Then post one short message: what the new files cover, any that could not be read, and the suggested next lesson. Do not quiz.`;
}
