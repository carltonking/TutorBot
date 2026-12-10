import { describe, expect, it } from "vitest";
import { readAssignmentPage } from "./assignment-page.js";

// Shapes follow the public API documentation: Canvas Assignments, Planner, Users (todo) and
// Submissions resources (developerdocs.instructure.com), and Blackboard's "calendar apis" guide
// (docs.blackboard.com, GET /learn/api/public/v1/calendars/items). A signed-in browser shows such
// an address as the page's text, here inside <pre>.
const now = new Date("2026-12-01T12:00:00Z");
const timeZone = "America/New_York";
const read = (body: string, url: string, savedAs?: "canvas" | "blackboard" | "other") =>
  readAssignmentPage({
    html: `<html><body><pre>${body}</pre></body></html>`,
    url,
    now,
    timeZone,
    savedAs,
  });

const assignments = [
  {
    id: 11,
    name: "Essay 1",
    due_at: "2026-12-09T04:59:00Z",
    points_possible: 10,
    html_url: "https://canvas.school.example/courses/7/assignments/11",
    submission_types: ["online_upload"],
    published: true,
    submission: { workflow_state: "graded", score: 9, late: true, missing: false, excused: false },
  },
  {
    id: 12,
    name: "Problem set",
    due_at: "2026-11-30T04:59:00Z",
    points_possible: 20,
    html_url: "https://canvas.school.example/courses/7/assignments/12",
    submission_types: ["online_upload"],
    submission: { workflow_state: "unsubmitted", missing: true },
  },
  {
    id: 13,
    name: "Unit quiz",
    due_at: null,
    html_url: "https://canvas.school.example/courses/7/assignments/13",
    is_quiz_assignment: true,
    quiz_id: 5,
    submission_types: ["online_quiz"],
    submission: { workflow_state: "submitted" },
  },
  {
    id: 14,
    name: "Week forum",
    html_url: "https://elsewhere.example/x",
    submission_types: ["discussion_topic"],
    discussion_topic: { id: 8 },
    submission: { excused: true },
  },
  { id: 15, name: "Hidden draft", published: false },
];
const url =
  "https://canvas.school.example/api/v1/courses/7/assignments?include[]=submission&per_page=100";

describe("Canvas JSON", () => {
  it("reads the assignments list on a vanity domain, with status, score, ids and own-site links", async () => {
    const result = await read(`while(1);${JSON.stringify(assignments)}`, url, "canvas");
    expect(result?.platform).toBe("canvas");
    expect(result?.readings.map((r) => [r.externalId, r.status, r.type])).toEqual([
      ["assignment:11", "graded", "homework"],
      ["assignment:12", "missing", "homework"],
      ["quiz:5", "submitted", "quiz"],
      ["discussion:8", "excused", "discussion"],
    ]);
    expect(result?.readings[0]).toMatchObject({
      score: 9,
      points: 10,
      dueAt: "2026-12-09T04:59:00.000Z",
      url: "https://canvas.school.example/courses/7/assignments/11",
    });
    expect(result?.readings[3]?.url).toBeUndefined();
  });

  it("is recognised on a saved site left as other, by its API path", async () => {
    expect((await read("[]", url, "other"))?.platform).toBe("canvas");
  });

  it("reports more pages when the list is as long as per_page", async () => {
    const full = Array.from({ length: 2 }, (_, i) => ({ id: i + 1, name: `A${i}` }));
    const result = await read(
      JSON.stringify(full),
      "https://canvas.school.example/api/v1/courses/7/assignments?per_page=2",
      "canvas",
    );
    expect(result?.warnings.join(" ")).toContain("page=2");
    expect((await read(JSON.stringify(full), url, "canvas"))?.warnings.join(" ")).not.toContain(
      "page=2",
    );
  });

  it("asks for sign-in on an error body, and warns on non-JSON or an empty list", async () => {
    const refused = await read(
      '{"errors":[{"message":"user authorisation required"}]}',
      url,
      "canvas",
    );
    expect(refused?.readings).toEqual([]);
    expect(refused?.warnings.join(" ")).toMatch(/Sign in/);
    expect((await read("<h1>Log in</h1>", url, "canvas"))?.warnings.join(" ")).toMatch(/not JSON/);
    expect((await read("[]", url, "canvas"))?.warnings.join(" ")).toMatch(/No assignments/);
  });

  it("reads planner items and skips notes and events", async () => {
    const planner = [
      {
        plannable_type: "assignment",
        plannable_id: 21,
        course_id: 7,
        context_name: "Sample Course 101",
        html_url: "/courses/7/assignments/21",
        plannable: { title: "Lab 4", due_at: "2026-12-10T04:59:00Z", points_possible: 12 },
        submissions: { graded: false, late: false, missing: false, needs_grading: true },
      },
      { plannable_type: "planner_note", plannable_id: 22, plannable: { title: "Buy pens" } },
      {
        plannable_type: "quiz",
        plannable_id: 23,
        context_name: "Sample Course 101",
        plannable: { title: "Quiz 3" },
        plannable_date: "2026-12-11T04:59:00Z",
        submissions: false,
      },
    ];
    const result = await read(
      JSON.stringify(planner),
      "https://canvas.school.example/api/v1/planner/items",
      "canvas",
    );
    expect(result?.readings.map((r) => [r.externalId, r.courseName, r.status, r.dueAt])).toEqual([
      ["assignment:21", "Sample Course 101", "submitted", "2026-12-10T04:59:00.000Z"],
      ["quiz:23", "Sample Course 101", "unknown", "2026-12-11T04:59:00.000Z"],
    ]);
    expect(result?.readings[0]?.url).toBe("https://canvas.school.example/courses/7/assignments/21");
  });

  it("reads only submitting to-do items", async () => {
    const todo = [
      {
        type: "submitting",
        context_name: "Sample Course 101",
        assignment: {
          id: 31,
          name: "Essay 5",
          due_at: "2026-12-12T04:59:00Z",
          html_url: "https://canvas.school.example/courses/7/assignments/31",
        },
        ignore: "https://canvas.school.example/api/v1/users/self/todo/x/submitting?permanent=0",
      },
      { type: "grading", assignment: { id: 32, name: "Teacher work" } },
    ];
    const result = await read(
      JSON.stringify(todo),
      "https://canvas.school.example/api/v1/users/self/todo",
      "canvas",
    );
    expect(result?.readings).toHaveLength(1);
    expect(result?.readings[0]).toMatchObject({
      externalId: "assignment:31",
      status: "not_started",
    });
  });

  it("reads no other API address", async () => {
    const result = await read(
      "[]",
      "https://canvas.school.example/api/v1/courses/7/users",
      "canvas",
    );
    expect(result?.readings).toEqual([]);
    expect(result?.warnings.length).toBeGreaterThan(0);
  });
});

const calendar = {
  results: [
    {
      id: "_1_1",
      type: "GradebookColumn",
      calendarId: "_9_1",
      calendarName: "Sample Course 101",
      title: "Essay 1",
      start: "2026-12-09T04:59:00.000Z",
      end: "2026-12-09T04:59:00.000Z",
      dynamicCalendarItemProps: { gradable: true, attemptable: true, eventType: "Due Date" },
    },
    {
      id: "_2_1",
      type: "OfficeHours",
      calendarName: "Sample Course 101",
      title: "Open hours",
      start: "2026-12-09T15:00:00.000Z",
    },
  ],
};
const calendarUrl =
  "https://learn.school.example/learn/api/public/v1/calendars/items?courseId=_9_1&type=GradebookColumn";

describe("Blackboard calendar JSON", () => {
  it("reads an item whose date is not text as having no date", async () => {
    const item = { type: "GradebookColumn", id: 1, title: "X", start: { toString: 1 } };
    const result = await read(JSON.stringify({ results: [item] }), calendarUrl, "blackboard");
    expect(result?.readings).toMatchObject([{ title: "X" }]);
    expect(result?.readings[0]?.dueAt).toBeUndefined();
  });

  it("sends a refusal for want of an app token to the page on screen", async () => {
    const refused = { status: 401, message: "Bearer token is missing or invalid" };
    const result = await read(JSON.stringify(refused), calendarUrl, "blackboard");
    expect(result?.warnings).toEqual([expect.stringContaining("save it with save_assignments")]);
  });

  it("reads graded calendar items and skips other types", async () => {
    const result = await read(JSON.stringify(calendar), calendarUrl, "blackboard");
    expect(result?.platform).toBe("blackboard");
    expect(result?.readings).toHaveLength(1);
    expect(result?.readings[0]).toMatchObject({
      externalId: "calendar:_1_1",
      courseName: "Sample Course 101",
      title: "Essay 1",
      dueAt: "2026-12-09T04:59:00.000Z",
      status: "unknown",
    });
  });

  it("is recognised by its path on a site saved as other", async () => {
    expect((await read('{"results":[]}', calendarUrl, "other"))?.platform).toBe("blackboard");
  });

  it("warns about an empty window or a next page", async () => {
    expect((await read('{"results":[]}', calendarUrl, "blackboard"))?.warnings.join(" ")).toMatch(
      /No graded items/,
    );
    expect(
      (
        await read(
          JSON.stringify({ ...calendar, paging: { nextPage: "/x" } }),
          calendarUrl,
          "blackboard",
        )
      )?.warnings.join(" "),
    ).toMatch(/first page/);
  });
});
