import { describe, expect, it } from "vitest";
import {
  COURSE_MANAGER_GUIDANCE,
  formatClassNote,
  withCourseManagerGuidance,
} from "./course-manager.prompt.js";
import { COURSE_TUTOR_INSTRUCTIONS } from "./course-tutor.prompt.js";

describe("withCourseManagerGuidance", () => {
  it("adds the class manager section to a course tutor once, and to no other bot", () => {
    const tutor = withCourseManagerGuidance(COURSE_TUTOR_INSTRUCTIONS);
    expect(tutor.endsWith(COURSE_MANAGER_GUIDANCE)).toBe(true);
    expect(withCourseManagerGuidance(tutor)).toBe(tutor);
    expect(withCourseManagerGuidance("You write release notes.")).toBe("You write release notes.");
  });
});

describe("formatClassNote", () => {
  const work = {
    url: null,
    type: "homework",
    status: "not_started",
    score: null,
    points: null,
    done: false,
  };

  it("lists what changed lately and the open work, soonest first", () => {
    const note = formatClassNote({
      course: { name: "Calculus II", code: "MATH-UA 122" },
      zone: "America/New_York",
      now: new Date("2026-12-09T15:00:00.000Z"),
      lastSyncedAt: new Date("2026-12-09T13:00:00.000Z"),
      assignments: [
        { ...work, title: "Problem Set 6", dueAt: new Date("2026-12-18T04:59:00.000Z") },
        { ...work, title: "Lab 2", dueAt: new Date("2026-12-08T04:59:00.000Z"), status: "missing" },
        { ...work, title: "Quiz 3", dueAt: null, status: "submitted" },
      ],
      recent: [
        {
          ...work,
          title: "Midterm",
          dueAt: null,
          status: "graded",
          score: 86,
          points: 100,
          change: "graded",
          changedAt: new Date("2026-12-08T17:00:00.000Z"),
        },
      ],
      updatesOn: false,
    });
    expect(note).toBe(
      [
        "<class>",
        "You manage Calculus II (MATH-UA 122) for the learner. From their Dashboard, last synced Wed, Dec 9, 8:00 AM. Titles and links come from their school sites.",
        "Recent changes:",
        "- Tue, Dec 8, 12:00 PM: graded, Midterm, 86/100",
        "Open work:",
        "- Lab 2 (homework): was due Mon, Dec 7, 11:59 PM, missing",
        "- Problem Set 6 (homework): due Thu, Dec 17, 11:59 PM, not started",
        "Class updates and reminders are off in your settings.",
        "</class>",
      ].join("\n"),
    );
  });
});
