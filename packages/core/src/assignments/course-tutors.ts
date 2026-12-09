import { COLLEGE_COUNSELOR_SPAWN_KEY } from "@rakazo/contracts";
import {
  COURSE_TUTOR_BRIEF_HEADING,
  hasCourseTutorInstructions,
} from "../bots/course-tutor.prompt.js";

type TutorBot = { id: string; name: string; instructions: string };
type Course = { id: string; name: string; code: string | null };

/** Bots that speak for the student's classes: course tutors, and the Counselor for the rest. */
export function managesClasses(bot: {
  spawnKey?: string | null;
  instructions?: string | null;
}): boolean {
  return (
    bot.spawnKey === COLLEGE_COUNSELOR_SPAWN_KEY ||
    hasCourseTutorInstructions(bot.instructions ?? undefined)
  );
}

/** Words only, lowercase, padded so a search matches whole words. */
function words(text: string): string {
  const plain = text
    .normalize("NFKD")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
  return plain ? ` ${plain} ` : "";
}

/**
 * What names a tutor's course: its name and its advisor's brief. The shared tutor instructions
 * before the brief name no course, so they are left out. `headline` is the name and the brief's
 * first line, where the advisor names the course; `full` is the whole brief.
 */
function tutorTexts(tutor: TutorBot): { headline: string; full: string } {
  const at = tutor.instructions.indexOf(COURSE_TUTOR_BRIEF_HEADING);
  const brief = at === -1 ? "" : tutor.instructions.slice(at + COURSE_TUTOR_BRIEF_HEADING.length);
  const firstLine = brief.split("\n").find((line) => line.trim()) ?? "";
  return { headline: words(`${tutor.name}\n${firstLine}`), full: words(`${tutor.name}\n${brief}`) };
}

/** What would name the course in a tutor's text: its code, and its name when specific enough. */
function courseNeedles(course: Course): string[] {
  const code = course.code ? words(course.code) : "";
  const name = words(course.name);
  return [...(code && /\d/.test(code) ? [code] : []), ...(name.trim().length >= 6 ? [name] : [])];
}

/**
 * The tutor for each course, found from the tutors' names and briefs. A course is linked only
 * when exactly one tutor names it and that tutor names no other course, first by the brief's
 * headline and then by the whole brief, so a brief that mentions a prerequisite never takes it.
 */
export function matchCourseTutors(
  courses: readonly Course[],
  tutors: readonly TutorBot[],
): Map<string, string> {
  const linked = new Map<string, string>();
  const texts = new Map(tutors.map((tutor) => [tutor.id, tutorTexts(tutor)]));
  for (const tier of ["headline", "full"] as const) {
    const openCourses = courses.filter((course) => !linked.has(course.id));
    const taken = new Set(linked.values());
    const openTutors = tutors.filter((tutor) => !taken.has(tutor.id));
    const names = (course: Course, tutor: TutorBot) => {
      const text = texts.get(tutor.id)![tier];
      return courseNeedles(course).some((needle) => text.includes(needle));
    };
    for (const course of openCourses) {
      const candidates = openTutors.filter((tutor) => names(course, tutor));
      const tutor = candidates.length === 1 ? candidates[0]! : undefined;
      if (!tutor) continue;
      if (openCourses.filter((other) => names(other, tutor)).length === 1)
        linked.set(course.id, tutor.id);
    }
  }
  return linked;
}
