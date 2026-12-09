import { JSDOM } from "jsdom";
import { describe, expect, it } from "vitest";
import { readAssignmentPage } from "./assignment-page.js";
import { readBlackboard } from "./blackboard.js";

// Blackboard Learn is closed source and publishes no page templates, so these fixtures are
// deliberately plain: links of the documented shape (`course_id` and `content_id` parameters,
// ids like "_21_1") with the row's words beside them, on the pages Blackboard's help names
// ("My Grades" and a course content folder). The reader finds rows by link shape and text.
const now = new Date("2026-12-01T12:00:00Z");
const timeZone = "America/New_York";

function read(html: string, path: string, host = "https://learn.school.example") {
  const url = new URL(path, host);
  const { document } = new JSDOM(html, { url: url.href }).window;
  return readBlackboard({ document, url, now, timeZone });
}

const gradeRow = (id: string, title: string, words: string) =>
  `<div class="anything"><div><a href="/webapps/blackboard/execute/uploadAssignment?content_id=_${id}_1&amp;course_id=_9_1&amp;sid=secret">${title}</a></div><div>${words}</div></div>`;
const gradesPage = (rows: string) =>
  `<h1>Sample Course 101</h1><div id="grades_wrapper">${rows}</div>`;
const gradesPath = "/webapps/bb-mygrades-bb_bb60/myGrades?course_id=_9_1&stream_name=mygrades";

describe("readBlackboard My Grades", () => {
  it("reads due date with zone, score, points and a link with only course and content ids", () => {
    const { readings } = read(
      gradesPage(
        gradeRow("11", "Essay 1", "Due: Dec 8, 2026 11:59 PM EST Submitted") +
          gradeRow("12", "Unit quiz", "Due: Dec 2, 2026 11:59 PM 9 / 10"),
      ),
      gradesPath,
    );
    expect(readings[0]).toMatchObject({
      externalId: "content:11",
      status: "submitted",
      dueAt: "2026-12-09T04:59:00.000Z",
      url: "https://learn.school.example/webapps/blackboard/execute/uploadAssignment?content_id=_11_1&course_id=_9_1",
    });
    expect(readings[1]).toMatchObject({ type: "quiz", status: "graded", score: 9, points: 10 });
  });

  it("warns about a date it cannot read and about an empty list, naming the calendar JSON", () => {
    const odd = read(gradesPage(gradeRow("13", "Odd", "Due: Dec 8")), gradesPath);
    expect(odd.readings).toHaveLength(1);
    expect(odd.warnings.join(" ")).toMatch(/could not be read/);
    const empty = read(gradesPage(""), gradesPath);
    expect(empty.warnings.join(" ")).toMatch(/No assignments/);
    expect(empty.warnings.join(" ")).toContain(
      "https://learn.school.example/learn/api/public/v1/calendars/items?courseId=_9_1&type=GradebookColumn&since=",
    );
  });

  it("says Ultra pages cannot be read and names the calendar address for the course", () => {
    const { readings, warnings } = read("<div id='app'></div>", "/ultra/courses/_9_1/outline");
    expect(readings).toEqual([]);
    expect(warnings.join(" ")).toMatch(/Ultra/);
    expect(warnings.join(" ")).toContain("courseId=_9_1");
  });

  it("survives broken markup", () => {
    expect(read("<div><a href='/x?content_id=_1_1", gradesPath).readings).toEqual([]);
  });
});

describe("readBlackboard content folder", () => {
  const folder = `<h1>Sample Course 101</h1><ul id="content_listContainer"><li><h3><a href="/webapps/assignment/uploadAssignment?content_id=_21_1&amp;course_id=_9_1">Lab 3</a></h3><div>Due: Dec 8, 2026 11:59 PM EST Points: 10</div></li><li><h3><a href="/bbcswebdav/pid-5-dt-content-rid-9/slides.pdf?content_id=_22_1">Slides</a></h3></li></ul>`;
  it("reads assignment tool links and ignores files", () => {
    const { readings } = read(
      folder,
      "/webapps/blackboard/content/listContent.jsp?course_id=_9_1&content_id=_5_1",
    );
    expect(readings).toHaveLength(1);
    expect(readings[0]).toMatchObject({
      externalId: "content:21",
      title: "Lab 3",
      dueAt: "2026-12-09T04:59:00.000Z",
    });
  });
});

describe("Blackboard page selection", () => {
  it("reads a school host by its saved platform or by the classic grades path", async () => {
    const html = gradesPage(gradeRow("11", "Essay 1", "Due: Dec 8, 2026 11:59 PM EST"));
    const url = `https://bb.school.example${gradesPath}`;
    expect(
      (await readAssignmentPage({ html, url, now, timeZone, savedAs: "blackboard" }))?.platform,
    ).toBe("blackboard");
    expect(
      (await readAssignmentPage({ html, url, now, timeZone, savedAs: "other" }))?.platform,
    ).toBe("blackboard");
  });
});
