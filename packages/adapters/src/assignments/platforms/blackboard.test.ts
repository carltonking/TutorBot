import { JSDOM } from "jsdom";
import { describe, expect, it } from "vitest";
import { readAssignmentPage } from "./assignment-page.js";
import { readBlackboard } from "./blackboard.js";

const now = new Date("2026-12-01T12:00:00Z");
const timeZone = "America/New_York";

function read(html: string, path: string, host = "https://learn.school.example") {
  const url = new URL(path, host);
  const { document } = new JSDOM(html, { url: url.href }).window;
  return readBlackboard({ document, url, now, timeZone });
}

const gradeRow = (
  id: string,
  title: string,
  category: string,
  due: string,
  grade: string,
  possible: string,
  activity = "",
) =>
  `<div class="sortable_item_row graded_item_row row" data-contentid="_${id}_1"><div class="cell gradable"><a href="/webapps/blackboard/execute/uploadAssignment?content_id=_${id}_1&amp;course_id=_9_1&amp;sid=secret">${title}</a><div class="itemCat">${category}</div><div class="dueDate">${due}</div></div><div class="cell activity timestamp">${activity}</div><div class="cell grade"><span class="grade">${grade}</span><span class="pointsPossible">/${possible}</span></div></div>`;
const gradesPage = (rows: string) =>
  `<span id="courseMenu_link">Sample Course 101</span><div id="grades_wrapper">${rows}</div>`;
const gradesPath = "/webapps/bb-mygrades-bb_bb60/myGrades?course_id=_9_1&stream_name=mygrades";

describe("readBlackboard My Grades", () => {
  it("reads due date with zone, score, points, type and a link with only course and content ids", () => {
    const { readings } = read(
      gradesPage(
        gradeRow(
          "11",
          "Essay 1",
          "Assignment",
          "Due: Dec 8, 2026 11:59 PM EST",
          "-",
          "100",
          "Submitted",
        ) + gradeRow("12", "Unit Test", "Test", "Due: Dec 2, 2026 11:59 PM", "9", "10"),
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

  it("warns about a date it cannot read and about an empty list", () => {
    const odd = read(
      gradesPage(gradeRow("13", "Odd", "Assignment", "Due: 8. Dezember 2026", "-", "10")),
      gradesPath,
    );
    expect(odd.readings).toHaveLength(1);
    expect(odd.warnings.join(" ")).toMatch(/could not be read/);
    expect(read(gradesPage(""), gradesPath).warnings.join(" ")).toMatch(/No assignments/);
  });

  it("refuses Ultra and other pages, and survives broken markup", () => {
    expect(read("<div>", "/ultra/stream").warnings[0]).toMatch(/Ultra/);
    expect(read("<div class='graded_item_row'><a href", gradesPath).readings).toEqual([]);
  });
});

describe("readBlackboard content folder", () => {
  const folder = `<h1>Sample Course 101</h1><ul id="content_listContainer"><li id="contentListItem:_21_1"><img class="item_icon" alt="Assignment"><h3><a href="/webapps/assignment/uploadAssignment?content_id=_21_1&amp;course_id=_9_1">Lab 3</a></h3><div class="details"><div>Due: Dec 8, 2026 11:59 PM EST  Points: 10</div></div></li><li id="contentListItem:_22_1"><img alt="File"><h3><a href="/x">Slides</a></h3></li></ul>`;
  it("reads assignments and tests and ignores files", () => {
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
    const html = gradesPage(
      gradeRow("11", "Essay 1", "Assignment", "Due: Dec 8, 2026 11:59 PM EST", "-", "100"),
    );
    const url = `https://bb.school.example${gradesPath}`;
    expect(
      (await readAssignmentPage({ html, url, now, timeZone, savedAs: "blackboard" }))?.platform,
    ).toBe("blackboard");
    expect(
      (await readAssignmentPage({ html, url, now, timeZone, savedAs: "other" }))?.platform,
    ).toBe("blackboard");
  });
});
