import { describe, expect, it } from "vitest";
import {
  COURSE_TUTOR_BRIEF_HEADING,
  COURSE_TUTOR_INSTRUCTIONS,
} from "../bots/course-tutor.prompt.js";
import { matchCourseTutors } from "./course-tutors.js";

const tutor = (id: string, name: string, brief: string) => ({
  id,
  name,
  instructions: `${COURSE_TUTOR_INSTRUCTIONS}\n${COURSE_TUTOR_BRIEF_HEADING}\n${brief}`,
});

describe("matchCourseTutors", () => {
  it("links each course to the tutor whose brief names its code or name", () => {
    const linked = matchCourseTutors(
      [
        { id: "calc", name: "MATH-UA 122.001", code: "MATH-UA 122" },
        { id: "cosmo", name: "Introduction to Cosmology", code: null },
      ],
      [
        tutor(
          "t1",
          "Calculus II Tutor",
          "Your learner's tutor for MATH-UA 122.001 Calculus II (Fall).",
        ),
        tutor(
          "t2",
          "Cosmology Tutor",
          "Your learner's tutor for PHYS-UA 15 Introduction to Cosmology.",
        ),
      ],
    );
    expect(Object.fromEntries(linked)).toEqual({ calc: "t1", cosmo: "t2" });
  });

  it("does not let a prerequisite named deeper in a brief take that course", () => {
    const linked = matchCourseTutors(
      [
        { id: "calc1", name: "Calculus I", code: "MATH-UA 121" },
        { id: "calc2", name: "Calculus II", code: "MATH-UA 122" },
      ],
      [
        tutor(
          "t1",
          "Calculus II Tutor",
          "Tutor for MATH-UA 122 Calculus II.\nPrerequisite: MATH-UA 121.",
        ),
      ],
    );
    expect(Object.fromEntries(linked)).toEqual({ calc2: "t1" });
  });

  it("leaves a course unlinked when two tutors name it", () => {
    const linked = matchCourseTutors(
      [{ id: "calc", name: "Calculus II", code: "MATH-UA 122" }],
      [
        tutor("t1", "Calc Tutor", "Tutor for MATH-UA 122."),
        tutor("t2", "Exam Prep", "Practice for MATH-UA 122 exams."),
      ],
    );
    expect(linked.size).toBe(0);
  });

  it("never reads a course from the shared tutor instructions", () => {
    const blank = { id: "t1", name: "Course Tutor", instructions: COURSE_TUTOR_INSTRUCTIONS };
    expect(matchCourseTutors([{ id: "c", name: "Visuals", code: null }], [blank]).size).toBe(0);
  });
});
