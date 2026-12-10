import { JSDOM } from "jsdom";
import { describe, expect, it } from "vitest";
import { readAssignmentPage } from "./assignment-page.js";
import { readMoodle } from "./moodle.js";

// Fixtures follow the Moodle sources (MOODLE_405_STABLE), fake courses only:
//  - index: mod/assign/classes/output/renderer.php, render_assign_course_index_summary (html_table
//    rows [section,] link, userdate or "-", submission info, grade info);
//  - course page: course/format/templates/local/content/section/cmitem.mustache, cm/cmname.mustache,
//    core_course/activity_date.mustache and completion_manual.mustache;
//  - timeline: blocks/timeline/templates/event-list-content.mustache and event-list-item.mustache.
const now = new Date("2026-12-01T12:00:00Z");
const timeZone = "America/New_York";
const crumb =
  '<nav><ol class="breadcrumb"><li><a href="/my/">Dashboard</a></li><li><a href="/course/view.php?id=2">Sample Course 101</a></li></ol></nav>';

function read(html: string, path: string, host = "https://moodle.school.example") {
  const url = new URL(path, host);
  const { document } = new JSDOM(html, { url: url.href }).window;
  return readMoodle({ document, url, now, timeZone });
}

// mod_assign's course index: Topic, Assignment, Due date, Submission, Grade.
const indexRow = (id: string, title: string, due: string, submission: string, grade: string) =>
  `<tr><td class="cell c0">Week 1</td><td class="cell c1"><a href="/mod/assign/view.php?id=${id}&amp;sesskey=abc">${title}</a></td><td class="cell c2">${due}</td><td class="cell c3">${submission}</td><td class="cell c4">${grade}</td></tr>`;
const indexPage = (rows: string) =>
  `<body id="page-mod-assign-index" class="path-mod-assign">${crumb}<table class="generaltable"><thead><tr><th>Topic</th><th>Assignments</th><th>Due date</th><th>Submission</th><th>Grade</th></tr></thead><tbody>${rows}<tr class="tabledivider"><td colspan="5"></td></tr></tbody></table></body>`;

describe("readMoodle assignment index", () => {
  it("reads due date, submission state, grade and a link that keeps only the id", () => {
    const { readings } = read(
      indexPage(
        indexRow(
          "31",
          "Essay 1",
          "Tuesday, 8 December 2026, 11:59 PM",
          "Submitted for grading",
          "-",
        ) +
          indexRow("32", "Lab 2", "Wednesday, 9 December 2026, 11:59 PM", "No submission", "-") +
          indexRow(
            "33",
            "Quiz-like task",
            "Monday, 30 November 2026, 11:59 PM",
            "Submitted for grading",
            "8.00 / 10.00",
          ),
      ),
      "/mod/assign/index.php?id=2",
    );
    expect(readings).toHaveLength(3);
    expect(readings[0]).toMatchObject({
      externalId: "cm:31",
      courseName: "Sample Course 101",
      dueAt: "2026-12-09T04:59:00.000Z",
      status: "submitted",
      url: "https://moodle.school.example/mod/assign/view.php?id=31",
    });
    expect(readings[1]?.status).toBe("not_started");
    expect(readings[2]).toMatchObject({ status: "graded", score: 8, points: 10 });
  });

  it("reads 24-hour and relative dates", () => {
    const { readings } = read(
      indexPage(
        indexRow("34", "A", "8 December 2026, 23:59", "", "") +
          indexRow("35", "B", "Tomorrow, 11:59 PM", "", ""),
      ),
      "/mod/assign/index.php?id=2",
    );
    expect(readings.map((r) => r.dueAt)).toEqual([
      "2026-12-09T04:59:00.000Z",
      "2026-12-03T04:59:00.000Z",
    ]);
  });

  it("returns a warning and no rows for an empty table or broken markup", () => {
    expect(read(indexPage(""), "/mod/assign/index.php?id=2").warnings.join(" ")).toMatch(
      /No assignments/,
    );
    expect(
      read(
        "<body id='page-x'><table class='generaltable'><tr><td><a href='/mod/assign/view.php?id=x'>t",
        "/mod/assign/index.php?id=2",
      ).readings,
    ).toEqual([]);
  });
});

// Course page: li.activity with the "Due:" line under the name and the completion control.
const activity = (module: string, id: string, title: string, dateLine: string, completion = "") =>
  `<li class="activity activity-wrapper ${module} modtype_${module}" id="module-${id}" data-for="cmitem" data-id="${id}"><div class="activitytitle modtype_${module}"><div class="activityname"><a href="/mod/${module}/view.php?id=${id}" class="aalink stretched-link"><span class="instancename">${title}<span class="accesshide"> Assignment</span></span></a></div></div><div data-region="activity-dates"><div><strong>Opened:</strong> Monday, 1 December 2026, 12:00 AM</div><div><strong>${dateLine.split(" ")[0]}</strong> ${dateLine.split(" ").slice(1).join(" ")}</div></div>${completion}</li>`;

describe("readMoodle course page", () => {
  const page = (items: string) =>
    `<body id="page-course-view-topics" class="path-course-view"><div class="page-header-headings"><h1>Sample Course 101</h1></div><ul>${items}</ul></body>`;

  it("reads assignments and quizzes with a deadline line, and ignores the rest", () => {
    const { readings } = read(
      page(
        activity(
          "assign",
          "41",
          "Essay 3",
          "Due: Tuesday, 8 December 2026, 11:59 PM",
          '<div data-region="completion-info"><button data-toggletype="manual:mark-done">Mark as done</button></div>',
        ) +
          activity(
            "quiz",
            "42",
            "Midterm exam",
            "Closes: Wednesday, 9 December 2026, 9:00 AM",
            '<div data-region="completion-info"><span>Done: Receive a grade</span></div>',
          ) +
          '<li class="activity resource modtype_resource" data-id="43"><div class="activityname"><a href="/mod/resource/view.php?id=43">Syllabus</a></div></li>' +
          activity("forum", "44", "Intro forum", "Opened: nothing"),
      ),
      "/course/view.php?id=2",
    );
    expect(readings.map((r) => [r.externalId, r.title, r.type, r.status])).toEqual([
      ["cm:41", "Essay 3", "homework", "not_started"],
      ["cm:42", "Midterm exam", "exam", "submitted"],
    ]);
  });

  it("warns that a single-section page reads only that section", () => {
    expect(
      read(
        page(activity("assign", "41", "Essay 3", "Due: Tuesday, 8 December 2026, 11:59 PM")),
        "/course/view.php?id=2&section=3",
      ).warnings.join(" "),
    ).toMatch(/Only this section/);
  });
});

describe("readMoodle timeline block", () => {
  const timeline = `<body id="page-my-index" class="path-my"><div data-region="timeline"><div data-region="event-list-wrapper">
<div data-region="event-list-content-date" data-timestamp="1796706000"><h4>Tuesday, 8 December</h4></div>
<div class="list-group-item timeline-event-list-item" data-region="event-list-item"><h5 class="h6 event-name mb-0 pb-1 text-truncate"><a href="/mod/assign/view.php?id=51" title="Essay 4 is due">Essay 4</a></h5><small class="mb-0">Sample Course 101</small><small class="text-end text-nowrap align-self-center ms-1">11:59 PM</small><a href="/mod/assign/view.php?id=51&amp;action=editsubmission">Add submission</a></div>
<div class="list-group-item" data-region="event-list-item"><a href="/mod/assign/view.php?id=52">Essay 5 opens</a><small class="text-end text-nowrap">9:00 AM</small></div>
</div><button data-action="more-events">Show more activities</button></div></body>`;

  it("reads due events, skips opens events and warns about Show more", () => {
    const result = read(timeline, "/my/");
    expect(result.readings).toHaveLength(1);
    expect(result.readings[0]).toMatchObject({
      externalId: "cm:51",
      title: "Essay 4",
      courseName: "Sample Course 101",
      status: "not_started",
      dueAt: "2026-12-09T04:59:00.000Z",
    });
    expect(result.warnings.join(" ")).toMatch(/Show more/);
  });

  // Moodle 5.0 event-list-item.mustache: the event is in the link title and the line under it.
  it("skips an opens event named only in its title and event line, and reads the course after it", () => {
    const page = `<body id="page-my-index" class="path-my"><div data-region="timeline"><div data-region="event-list-wrapper">
<div data-region="event-list-content-date" data-timestamp="1796706000"><h4>Tuesday, 8 December</h4></div>
<div data-region="event-list-item"><small class="text-nowrap">23:59</small><h5 class="event-name"><a href="/mod/assign/view.php?id=61" title="Essay 6 is due">Essay 6</a></h5><small class="mb-0">Assignment is due · Sample Course 101</small></div>
<div data-region="event-list-item"><small class="text-nowrap">08:00</small><h5 class="event-name"><a href="/mod/assign/view.php?id=62" title="Essay 7 opens">Essay 7</a></h5><small class="mb-0">Assignment opens · Sample Course 101</small></div>
</div></div></body>`;
    const result = read(page, "/my/");
    expect(result.readings).toMatchObject([
      { title: "Essay 6", courseName: "Sample Course 101", dueAt: "2026-12-09T04:59:00.000Z" },
    ]);
  });
});

describe("Moodle page selection", () => {
  it("uses the saved site's platform, or the page's body markup on an other site", async () => {
    const html = indexPage(indexRow("31", "Essay 1", "Tuesday, 8 December 2026, 11:59 PM", "", ""));
    const base = {
      html,
      now,
      timeZone,
      url: "https://learn.school.example/mod/assign/index.php?id=2",
    };
    expect((await readAssignmentPage({ ...base, savedAs: "moodle" }))?.platform).toBe("moodle");
    expect((await readAssignmentPage({ ...base, savedAs: "other" }))?.platform).toBe("moodle");
    expect(
      await readAssignmentPage({ ...base, html: "<h1>x</h1>", savedAs: "other" }),
    ).toBeUndefined();
  });
});
