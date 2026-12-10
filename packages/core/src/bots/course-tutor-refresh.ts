import {
  COURSE_TUTOR_BRIEF_HEADING,
  COURSE_TUTOR_INSTRUCTIONS,
  COURSE_TUTOR_METHOD,
  COURSE_TUTOR_QUESTIONS,
  COURSE_TUTOR_VISUALS,
  hasCourseTutorInstructions,
} from "./course-tutor.prompt.js";

/** A 64-bit FNV-1a hash of the text, as 16 hex digits. */
export function textFingerprint(text: string): string {
  let hash = 0xcbf29ce484222325n;
  for (let index = 0; index < text.length; index++) {
    hash ^= BigInt(text.charCodeAt(index));
    hash = (hash * 0x100000001b3n) & 0xffffffffffffffffn;
  }
  return hash.toString(16).padStart(16, "0");
}

/**
 * Fingerprints of every COURSE_TUTOR_INSTRUCTIONS a release has shipped before the current one.
 * A tutor saves its instructions when it is made, so one still holding an earlier template word
 * for word has never been edited and gets the current one. When the template changes, add the
 * fingerprint of the one it replaces.
 */
export const EARLIER_TUTOR_TEMPLATES: ReadonlySet<string> = new Set([
  "e65e8088c0565691",
  "e88e958df0beb960",
  "bc4d03fc5dff6602",
  "59ef05fb339d7f4a",
  "a2dd50be44e75859",
  "8966754c03a735ad",
  "eed45acad32a72f8",
  "af445dbf434246d6",
  "b4b739c02c107bf8",
  "7ea5e39cc7fbe5bc",
  "c91159245f6a0db6",
]);

/**
 * Saved instructions with an unedited earlier template swapped for the current one, keeping the
 * course brief a tutor made by the Counselor carries after it. Undefined when the template part
 * is not an earlier template exactly.
 */
export function withCurrentTutorTemplate(
  instructions: string,
  earlier: ReadonlySet<string> = EARLIER_TUTOR_TEMPLATES,
): string | undefined {
  const brief = instructions.indexOf(`\n${COURSE_TUTOR_BRIEF_HEADING}\n`);
  const template = brief === -1 ? instructions : instructions.slice(0, brief);
  if (!earlier.has(textFingerprint(template))) return undefined;
  return `${COURSE_TUTOR_INSTRUCTIONS}${instructions.slice(template.length)}`;
}

/**
 * A course tutor's saved instructions with the guidance added since it was made. An unedited
 * template is replaced whole. Instructions the learner edited are kept as they are, gaining only
 * the Visuals paragraph if they lack it: before the quiz rules where new tutors had it, or at the
 * end when that part was rewritten. Other bots' instructions are returned as is.
 */
export function withCurrentTutorGuidance(instructions: string): string {
  const current = withCurrentTutorTemplate(instructions);
  if (current !== undefined) return current;
  if (!hasCourseTutorInstructions(instructions) || instructions.includes(COURSE_TUTOR_VISUALS)) {
    return instructions;
  }
  const quizRules = instructions.indexOf("\nAsk every diagnostic or practice question with quiz");
  if (quizRules === -1) return `${instructions.trimEnd()}\n\n${COURSE_TUTOR_VISUALS}`;
  return `${instructions.slice(0, quizRules)}\n${COURSE_TUTOR_VISUALS}\n${instructions.slice(quizRules)}`;
}

/**
 * A course tutor's instructions with the current teaching method and question rules appended
 * where the learner's edited text lacks them, so every tutor runs the method the product's gates
 * expect. Applied at run time only: the saved text stays as the learner wrote it.
 */
export function withCurrentTutorMethod(instructions: string): string {
  if (!hasCourseTutorInstructions(instructions)) return instructions;
  const missing = [COURSE_TUTOR_METHOD, COURSE_TUTOR_QUESTIONS].filter(
    (section) => !instructions.includes(section),
  );
  return missing.length ? `${instructions.trimEnd()}\n\n${missing.join("\n\n")}` : instructions;
}
