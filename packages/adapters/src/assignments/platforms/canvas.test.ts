import { JSDOM } from "jsdom";
import { describe, expect, it } from "vitest";
import { readAssignmentPage } from "./assignment-page.js";
import { readCanvas } from "./canvas.js";
import { lmsDate } from "./lms-common.js";

const now = new Date("2026-12-01T12:00:00Z");
const timeZone = "America/New_York";
const crumbs =
  '<nav id="breadcrumbs"><ul><li><a href="/"><span>Home</span></a></li><li><a href="/courses/7"><span>Sample Course 101</span></a></li></ul></nav>';

// Structure of the assignment index (ui/features/assignment_index templates in Canvas LMS).
function indexRow(
  id: string,
  title: string,
  due: string,
  extra = "",
  href = `/courses/7/assignments/${id}`,
) {
  return `<li class="assignment search_show"><div id="assignment_${id}" class="ig-row"><div class="ig-type-icon"><i class="icon-assignment"></i></div><div class="ig-info"><a class="ig-title" href="${href}?session=secret">${title}</a></div><div class="ig-details"><div class="ig-details__item assignment-date-due" data-view="date-due">${due}</div><div class="ig-details__item js-score"><span class="screenreader-only">10 Points Possible</span><span aria-hidden="true">10 pts</span></div>${extra}</div></div></li>`;
}
const due = (full: string, short: string) =>
  `<span class="screenreader-only">Due ${short}</span><span aria-hidden="true" data-html-tooltip-title="${full}"><b>Due</b> ${short}</span>`;

function index(rows: string, path = "/courses/7/assignments", host = "https://canvas.example.edu") {
  const page = `<body id="application" class="ic-app">${crumbs}<div id="assignment_group_1" class="assignment_group"><div class="ig-header"><h2 class="ig-header-title"><button>Homework</button></h2></div><ul class="ig-list">${rows}</ul></div></body>`;
  const url = new URL(path, host);
  const { document } = new JSDOM(page, { url: url.href }).window;
  return readCanvas({ document, url, now, timeZone });
}

describe("readCanvas assignments index", () => {
  it("reads title, id, due date with a year from the tooltip, points and a clean link", () => {
    const { readings } = index(
      indexRow("11", "Essay 1", due("Dec 8, 2026 11:59pm", "Dec 8 at 11:59pm")),
    );
    expect(readings[0]).toMatchObject({
      platform: "canvas",
      externalId: "assignment:11",
      courseName: "Sample Course 101",
      title: "Essay 1",
      dueAt: "2026-12-09T04:59:00.000Z",
      status: "unknown",
      url: "https://canvas.example.edu/courses/7/assignments/11",
    });
  });

  it("reads a yearless date and rolls it into the next year after the new year", () => {
    const row = indexRow(
      "12",
      "Essay 2",
      '<span class="screenreader-only">Due Jan 5 at 8:00am</span>',
    );
    expect(index(row).readings[0]?.dueAt).toBe("2027-01-05T13:00:00.000Z");
  });

  it("types quizzes and discussions by link and icon, and keeps their own ids", () => {
    const rows =
      indexRow(
        "21",
        "Chapter test",
        due("Dec 9, 2026 9:00am", "Dec 9 at 9am"),
        "",
        "/courses/7/quizzes/5",
      ) +
      indexRow(
        "22",
        "Week 2 forum",
        due("Dec 9, 2026 9:00am", "Dec 9 at 9am"),
        "",
        "/courses/7/discussion_topics/8",
      );
    const { readings } = index(rows);
    expect(readings.map((r) => [r.externalId, r.type])).toEqual([
      ["quiz:5", "quiz"],
      ["discussion:8", "discussion"],
    ]);
  });

  it("ignores group headers, leaves no-due rows undated without a warning, and skips repeats", () => {
    const rows =
      indexRow("31", "Reading log", '<span class="screenreader-only">No Due Date</span>') +
      indexRow("31", "Reading log", "");
    const result = index(rows);
    expect(result.readings).toHaveLength(1);
    expect(result.readings[0]?.dueAt).toBeUndefined();
    expect(result.warnings).toEqual([]);
  });

  it("warns, never throws, on a due date it cannot read", () => {
    const result = index(
      indexRow("41", "Odd", '<span class="screenreader-only">Due 8. Dezember 2026 um 23:59</span>'),
    );
    expect(result.readings).toHaveLength(1);
    expect(result.warnings.join(" ")).toMatch(/could not be read/);
  });

  it("says an empty list may still be loading", () => {
    expect(index("").warnings.join(" ")).toMatch(/still be loading/);
  });

  it("refuses other pages and reads nothing from malformed markup", () => {
    expect(index(indexRow("1", "x", ""), "/courses/7/modules").warnings[0]).toMatch(
      /Open a Canvas course/,
    );
    const url = new URL("https://canvas.example.edu/courses/7/assignments");
    const { document } = new JSDOM("<div><li><a class=ig-title", { url: url.href }).window;
    expect(readCanvas({ document, url, now, timeZone }).readings).toEqual([]);
  });
});

// Structure of the grade summary (app/views/gradebooks/grade_summary.html.erb).
const env = JSON.stringify({
  submissions: [
    { assignment_id: 51, score: 8, excused: false, workflow_state: "graded" },
    {
      assignment_id: 52,
      score: null,
      excused: false,
      workflow_state: "unsubmitted",
      missing: true,
    },
  ],
  assignment_groups: [
    {
      assignments: [
        { id: 51, due_at: "2026-12-02T04:59:00Z", submission_types: ["online_upload"] },
        { id: 53, due_at: "2026-12-10T04:59:00Z", submission_types: ["online_quiz"] },
      ],
    },
  ],
});
const grades = `<script>window.ENV = ${env};</script>${crumbs}<table id="grades_summary"><tbody>
<tr class="student_assignment assignment_graded" id="submission_51"><th class="title" scope="row"><a href="/courses/7/assignments/51">Lab report</a><div class="context">Labs</div></th><td class="due">Dec 1 by 11:59pm</td><td class="status"></td><td class="assignment_score"><span class="grade">8</span><span> / 10</span></td></tr>
<tr class="student_assignment" id="submission_52"><th class="title" scope="row"><a href="/courses/7/assignments/52">Problem set</a></th><td class="due">Dec 3 by 11:59pm</td><td class="status"><span class="submission-missing-pill"></span></td><td class="assignment_score"><span class="grade">-</span><span> / 20</span></td></tr>
<tr class="student_assignment" id="submission_53"><th class="title" scope="row"><a href="/courses/7/assignments/53">Unit quiz</a></th><td class="due"></td><td class="status"></td><td class="assignment_score"><span class="grade">Excused</span></td></tr>
<tr class="group_total"><th class="title">Labs</th><td class="due"></td></tr>
</tbody></table>`;

describe("readCanvas grades page", () => {
  const url = new URL("https://canvas.example.edu/courses/7/grades");
  const read = (html: string) => {
    const { document } = new JSDOM(html, { url: url.href }).window;
    return readCanvas({ document, url, now, timeZone });
  };

  it("reads status, score, points and ENV dates, and skips group totals", () => {
    const { readings } = read(grades);
    expect(readings).toHaveLength(3);
    expect(readings[0]).toMatchObject({
      title: "Lab report",
      status: "graded",
      score: 8,
      points: 10,
      dueAt: "2026-12-02T04:59:00.000Z",
    });
    expect(readings[1]).toMatchObject({ status: "missing", dueAt: "2026-12-04T04:59:00.000Z" });
    expect(readings[2]).toMatchObject({ status: "graded", type: "quiz" });
  });

  it("falls back to the table's own text when the embedded data is unreadable", () => {
    const { readings } = read(
      grades.replace(/<script>.*?<\/script>/, "<script>window.ENV = {oops</script>"),
    );
    expect(readings[1]).toMatchObject({ status: "missing", dueAt: "2026-12-04T04:59:00.000Z" });
  });
});

describe("lmsDate", () => {
  it.each([
    ["Dec 8 at 11:59pm", "2026-12-09T04:59:00.000Z"],
    ["Dec 8 by 11:59pm", "2026-12-09T04:59:00.000Z"],
    ["Tue Dec 8 at 11:59pm EST", "2026-12-09T04:59:00.000Z"],
    ["Due tomorrow at 11:59pm", "2026-12-03T04:59:00.000Z"],
    ["Tuesday, 8 December 2026, 11:59 PM", "2026-12-09T04:59:00.000Z"],
    ["Dec 8, 2026 11:59pm", "2026-12-09T04:59:00.000Z"],
    ["Dec 8", undefined],
    ["Feb 30 at 9am", undefined],
  ])("%s", (raw, expected) => {
    expect(lmsDate(raw, now, timeZone)).toBe(expected);
  });
});

describe("Canvas page selection", () => {
  const html = `<body id="application" class="ic-app">${crumbs}<ul class="ig-list">${indexRow("11", "Essay 1", due("Dec 8, 2026 11:59pm", "Dec 8 at 11:59pm"))}</ul></body>`;
  const base = { html, now, timeZone };

  it("reads a vanity domain from the saved site's platform", async () => {
    const result = await readAssignmentPage({
      ...base,
      url: "https://canvas.school.example/courses/7/assignments",
      savedAs: "canvas",
    });
    expect(result?.platform).toBe("canvas");
    expect(result?.readings).toHaveLength(1);
  });

  it("reads an instructure.com host with no saved site", async () => {
    expect(
      (
        await readAssignmentPage({
          ...base,
          url: "https://sample.instructure.com/courses/7/assignments",
        })
      )?.platform,
    ).toBe("canvas");
  });

  it("recognises a Canvas page by its markup on a site saved as other", async () => {
    expect(
      (
        await readAssignmentPage({
          ...base,
          url: "https://lms.school.example/courses/7/assignments",
          savedAs: "other",
        })
      )?.platform,
    ).toBe("canvas");
  });

  it("does not read an unrelated page on a saved other site", async () => {
    expect(
      await readAssignmentPage({
        html: "<h1>Hi</h1>",
        now,
        timeZone,
        url: "https://lms.school.example/x",
        savedAs: "other",
      }),
    ).toBeUndefined();
  });
});
