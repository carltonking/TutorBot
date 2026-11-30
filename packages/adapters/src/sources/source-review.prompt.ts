export interface SourceReviewChanges {
  added: ReadonlyArray<{ id: string; name: string }>;
  removed: ReadonlyArray<{ name: string }>;
  failed: ReadonlyArray<{ name: string; error: string | null }>;
}

/** The turn that has a bot fold changed course files into its notes. File names are the owner's data. */
export function sourceReviewPrompt(changes: SourceReviewChanges): string {
  const quoted = (name: string) => JSON.stringify(name);
  const lists = [
    changes.added.length > 0 &&
      `New files (read each by id):\n${changes.added.map((file) => `- ${file.id}: ${quoted(file.name)}`).join("\n")}`,
    changes.removed.length > 0 &&
      `Removed files:\n${changes.removed.map((file) => `- ${quoted(file.name)}`).join("\n")}`,
    changes.failed.length > 0 &&
      `Could not be read:\n${changes.failed.map((file) => `- ${quoted(file.name)}${file.error ? `: ${file.error}` : ""}`).join("\n")}`,
  ].filter(Boolean);
  return `The learner's course files changed. Review only the files listed here and nothing else.

${lists.join("\n\n")}

Read each new file with sources_read or sources_search using its source_id. Add it to the topic map in your memory notes: each topic with the file name and its pages or slides, in course order, marking worked examples and practice problems. Delete only the notes that cite a removed file; never the learner's progress or your "Learner knows" list. Then post one short message: which files you read, what they cover, any that could not be read, and the suggested next lesson. Do not quiz.`;
}
