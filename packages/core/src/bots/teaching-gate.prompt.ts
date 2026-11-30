export function practiceBeforeTeachingRefusal(concept: string): string {
  return `Teach ${concept} first: explanation, Example 1, Example 2, then mark_taught.`;
}

export function diagnosticLimitRefusal(concept: string): string {
  return `Stop probing ${concept}: teach it.`;
}

export function lessonMissingRefusal(concept: string, missing: string): string {
  return `Not recorded: your messages in this chat since the last lesson lack ${missing}. Send an explanation of ${concept}, then Example 1 and Example 2 worked in full and labelled exactly that, then call mark_taught again.`;
}

export const LESSON_MISSING_EXPLANATION = "an explanation before the examples";
export const LESSON_MISSING_EXAMPLES = "Example 1 and Example 2";
