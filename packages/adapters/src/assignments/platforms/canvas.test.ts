import { JSDOM } from "jsdom";
import { describe, expect, it } from "vitest";
import { readAssignmentPage } from "./assignment-page.js";
import { readCanvas } from "./canvas.js";
import { lmsDate } from "./lms-common.js";

// Fixtures follow the Canvas LMS sources (AGPL), fake courses and titles only:
//  - index: ui/features/assignment_index/jst/AssignmentListItem.handlebars (div#assignment_<id>.ig-row,
//    a.ig-title, .ig-type-icon i, .assignment-date-due[data-view=date-due], .js-score) and
//    AssignmentGroupListItem.handlebars (div#assignment_group_<id> with ul.ig-list);
//    the due text is drawn by ui/shared/assignments/react/DateDue.tsx ("Due" then "Dec 8 at 11:59pm");
//  - grades: app/views/gradebooks/grade_summary.html.erb (table#grades_summary, tr#submission_<id>,
//    th.title, td.due, td.submitted, td.status pills, td.assignment_score) and the ENV that
//    gradebooks_controller.rb sets (submissions, assignment_groups).
const now = new Date("2026-12-01T12:00:00Z");
const timeZone = "America/New_York";
const crumbs =
  '<nav id="breadcrumbs"><ul><li><a href="/"><span>Home</span></a></li><li><a href="/courses/7"><span>Sample Course 101</span></a></li></ul></nav>';

function indexRow(opts: {
  id: string;
  title: string;
  due?: string;
  score?: string;
  icon?: string;
  href?: string;
}) {
  const href = opts.href ?? `/courses/7/assignments/${opts.id}`;
  return `<li><div id="assignment_${opts.id}" class="ig-row"><div class="ig-row__layout"><div class="ig-type-icon"><i class="${opts.icon ?? "icon-assignment"}"></i></div><div class="ig-info"><a href="${href}?session=secret" class="ig-title">${opts.title}</a></div><div class="ig-details"><div class="ig-details__item assignment-date-due" data-view="date-due">${opts.due ?? ""}</div><div class="ig-details__item js-score">${opts.score ?? '<span class="screenreader-only">10 Points Possible</span><span aria-hidden="true">10 pts</span>'}</div></div></div></div></li>`;
}
const due = (text: string) => `<span><strong>Due</strong> ${text}</span>`;

function index(rows: string, path = "/courses/7/assignments") {
  const page = `<body id="application" class="ic-app">${crumbs}<div id="assignment_group_1" class="assignment_group"><div class="ig-header"><h2 class="ig-header-title"><button>Homework</button></h2></div><div id="assignment_group_1_assignments" class="assignment-list"><ul class="collectionViewItems ig-list">${rows}</ul></div></div></body>`;
  const url = new URL(path, "https://canvas.example.edu");
  const { document } = new JSDOM(page, { url: url.href }).window;
  return readCanvas({ document, url, now, timeZone });
}

describe("readCanvas assignments index", () => {
  it("reads title, id, due date, points and a link without session parameters", () => {
    const { readings } = index(
      indexRow({ id: "11", title: "Essay 1", due: due("Dec 8 at 11:59pm") }),
    );
    expect(readings[0]).toMatchObject({
      platform: "canvas",
      externalId: "assignment:11",
      courseName: "Sample Course 101",
      title: "Essay 1",
      dueAt: "2026-12-09T04:59:00.000Z",
      points: 10,
      status: "unknown",
      url: "https://canvas.example.edu/courses/7/assignments/11",
    });
  });

  it("rolls a yearless January date into the next year", () => {
    expect(
      index(indexRow({ id: "12", title: "Essay 2", due: due("Jan 5 at 8:00am") })).readings[0]
        ?.dueAt,
    ).toBe("2027-01-05T13:00:00.000Z");
  });

  it("reads score, not-yet-graded and excused states from the score cell", () => {
    const rows =
      indexRow({ id: "13", title: "Graded", score: '<span class="score-display">8/10</span>' }) +
      indexRow({
        id: "14",
        title: "Waiting",
        score: '<span class="non-screenreader" aria-hidden="true">Not Yet Graded</span>',
      }) +
      indexRow({
        id: "15",
        title: "Excused one",
        score: '<span class="screenreader-only">This assignment has been excused.</span>',
      }) +
      indexRow({
        id: "16",
        title: "Empty",
        score: '<span title="No Submission" data-tooltip>-</span>',
      });
    expect(index(rows).readings.map((r) => [r.status, r.score])).toEqual([
      ["graded", 8],
      ["submitted", undefined],
      ["excused", undefined],
      ["not_started", undefined],
    ]);
  });

  it("names the course JSON when rows carry no status", () => {
    const { warnings } = index(indexRow({ id: "11", title: "Essay 1" }));
    expect(warnings.join(" ")).toContain(
      "https://canvas.example.edu/api/v1/courses/7/assignments?include[]=submission&per_page=100",
    );
  });

  it("types quizzes and discussions by link and icon, with their own ids", () => {
    const rows =
      indexRow({
        id: "21",
        title: "Chapter test",
        icon: "icon-quiz",
        href: "/courses/7/quizzes/5",
      }) +
      indexRow({
        id: "22",
        title: "Week 2 forum",
        icon: "icon-discussion",
        href: "/courses/7/discussion_topics/8",
      });
    expect(index(rows).readings.map((r) => [r.externalId, r.type])).toEqual([
      ["quiz:5", "quiz"],
      ["discussion:8", "discussion"],
    ]);
  });

  it("leaves Multiple Dates and empty cells undated without a warning, and skips repeats", () => {
    const rows =
      indexRow({ id: "31", title: "Reading log", due: due("Multiple Dates") }) +
      indexRow({ id: "31", title: "Reading log" });
    const result = index(rows);
    expect(result.readings).toHaveLength(1);
    expect(result.readings[0]?.dueAt).toBeUndefined();
    expect(result.warnings.join(" ")).not.toMatch(/could not be read/);
  });

  it("warns, never throws, on a due date it cannot read", () => {
    const result = index(
      indexRow({ id: "41", title: "Odd", due: due("8. Dezember 2026 um 23:59") }),
    );
    expect(result.readings).toHaveLength(1);
    expect(result.warnings.join(" ")).toMatch(/could not be read/);
  });

  it("says an empty list may still be loading", () => {
    expect(index("").warnings.join(" ")).toMatch(/still be loading/);
  });

  it("refuses other pages and survives malformed markup", () => {
    expect(index(indexRow({ id: "1", title: "x" }), "/courses/7/modules").warnings[0]).toMatch(
      /Open a Canvas course/,
    );
    const url = new URL("https://canvas.example.edu/courses/7/assignments");
    const { document } = new JSDOM("<div><li><a class=ig-title", { url: url.href }).window;
    expect(readCanvas({ document, url, now, timeZone }).readings).toEqual([]);
  });
});

const env = JSON.stringify({
  submissions: [
    {
      assignment_id: 51,
      score: 8,
      excused: false,
      workflow_state: "graded",
      submission_type: "online_upload",
      assignment_url: "/courses/7/assignments/51",
    },
    { assignment_id: 52, score: null, excused: false, workflow_state: "unsubmitted" },
  ],
  assignment_groups: [
    {
      id: 1,
      assignments: [
        {
          id: 51,
          due_at: "2026-12-02T04:59:00Z",
          submission_types: ["online_upload"],
          points_possible: 10,
        },
        { id: 53, due_at: null, submission_types: ["online_quiz"], points_possible: 5 },
      ],
    },
  ],
});
const gradeRow = (
  id: string,
  title: string,
  dueText: string,
  status: string,
  score: string,
  href = `/courses/7/assignments/${id}/submissions/99`,
) =>
  `<tr class="student_assignment assignment_graded" id="submission_${id}" data-muted="false"><th class="title" scope="row"><a href="${href}">${title}</a><div class="context">Labs</div></th><td class="due">${dueText}</td><td class="submitted"></td><td class="status" scope="row">${status}</td><td class="assignment_score">${score}</td></tr>`;
const grades = `<script>window.ENV = ${env};</script>${crumbs}<table id="grades_summary" class="ic-Table"><tbody>
${gradeRow("51", "Lab report", "Dec 1 by 11:59pm", "", '<span class="grade">8</span><span>/ 10</span>')}
${gradeRow("52", "Problem set", "Dec 3 by 11:59pm", '<span class="submission-missing-pill"></span>', '<span class="grade">-</span><span>/ 20</span>')}
${gradeRow("53", "Unit quiz", "", "", "EX")}
<tr class="student_assignment final_grade"><th class="title">Total</th><td class="due"></td></tr>
</tbody></table>`;

describe("readCanvas grades page", () => {
  const url = new URL("https://canvas.example.edu/courses/7/grades");
  const read = (html: string) => {
    const { document } = new JSDOM(html, { url: url.href }).window;
    return readCanvas({ document, url, now, timeZone });
  };

  it("reads status, score, points, ids from the submission link and ENV dates, skipping totals", () => {
    const { readings } = read(grades);
    expect(readings).toHaveLength(3);
    expect(readings[0]).toMatchObject({
      externalId: "assignment:51",
      status: "graded",
      score: 8,
      points: 10,
      dueAt: "2026-12-02T04:59:00.000Z",
    });
    expect(readings[1]).toMatchObject({ status: "missing", dueAt: "2026-12-04T04:59:00.000Z" });
    expect(readings[2]).toMatchObject({ status: "excused", type: "quiz" });
  });

  // grade_summary.html.erb puts the tooltip and screen reader text before the grade in its cell.
  it("reads EX after the cell's tooltip and screen reader text as excused", () => {
    const cell =
      '<span class="tooltip"><span class="grade"><span class="tooltip_wrap"><span class="tooltip_text score_teaser">Click to test a different score</span></span><span class="screenreader-only">Click to test a different score</span>EX</span></span>';
    const { readings } = read(grades.replace(">EX<", `>${cell}<`));
    expect(readings[2]).toMatchObject({ status: "excused" });
  });

  it("falls back to the table text when the embedded data is unreadable", () => {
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
    ["Dec 8, 11:59 PM", "2026-12-09T04:59:00.000Z"],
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
  const html = `<body id="application" class="ic-app">${crumbs}<ul class="ig-list">${indexRow({ id: "11", title: "Essay 1", due: due("Dec 8 at 11:59pm") })}</ul></body>`;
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

  it("keeps what a site saved as other lists as other, never as Canvas work", async () => {
    const result = await readAssignmentPage({
      ...base,
      url: "https://lms.school.example/courses/7/assignments",
      savedAs: "other",
    });
    expect(result?.readings.length).toBeGreaterThan(0);
    expect(new Set(result?.readings.map((reading) => reading.platform))).toEqual(
      new Set(["other"]),
    );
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
