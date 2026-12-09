export function practiceBeforeTeachingRefusal(concept: string): string {
  return `Practice on ${concept} comes after you teach it and call mark_taught, or after the learner answers a diagnostic on it correctly.`;
}

export function diagnosticLimitRefusal(concept: string): string {
  return `Stop probing ${concept}: teach it.`;
}

export function answerUnrecordedRefusal(concept: string): string {
  return `First judge the learner's answer to your question on ${concept}: tell them whether it was right and why, and call record_answer (skipped if they did not answer it).`;
}
