import { describe, expect, it } from "vitest";
import { readAssignmentPage } from "./assignment-page.js";

// A site counts as read when its page was an assignment list, even an empty one, and not when it
// was a home page, a sign-in page, an error body or a page the reader does not know.
const now = new Date("2026-12-01T12:00:00Z");
const timeZone = "America/New_York";
const read = (html: string, url: string, savedAs?: "canvas" | "moodle" | "blackboard" | "sakai") =>
  readAssignmentPage({ html, url, now, timeZone, savedAs });
const json = (body: string) => `<html><body><pre>${body}</pre></body></html>`;

describe("listFound", () => {
  it("Canvas: an empty grade table or index counts, a home page, an unloaded index or an error does not", async () => {
    const crumbs =
      '<nav id="breadcrumbs"><ul><li>Home</li><li><a>Sample Course 101</a></li></ul></nav>';
    const grades = `${crumbs}<table id="grades_summary"><tbody></tbody></table>`;
    expect((await read(grades, "https://c.example/courses/7/grades", "canvas"))?.listFound).toBe(
      true,
    );
    const empty = `${crumbs}<div class="assignment_group"><ul class="ig-list"><li>No assignments in this group</li></ul></div>`;
    expect(
      (await read(empty, "https://c.example/courses/7/assignments", "canvas"))?.listFound,
    ).toBe(true);
    const unloaded = `${crumbs}<div class="assignment_group"><ul class="ig-list"></ul></div>`;
    expect(
      (await read(unloaded, "https://c.example/courses/7/assignments", "canvas"))?.listFound,
    ).toBeFalsy();
    expect((await read(crumbs, "https://c.example/courses/7", "canvas"))?.listFound).toBeFalsy();
    expect(
      (await read("<h1>Log in</h1>", "https://c.example/login/canvas", "canvas"))?.listFound,
    ).toBeFalsy();
  });

  it("Canvas JSON: an empty list counts, an error body or other address does not", async () => {
    const url = "https://c.example/api/v1/courses/7/assignments?per_page=100";
    expect((await read(json("[]"), url, "canvas"))?.listFound).toBe(true);
    expect(
      (await read(json('{"errors":[{"message":"x"}]}'), url, "canvas"))?.listFound,
    ).toBeFalsy();
    expect(
      (await read(json("[]"), "https://c.example/api/v1/courses/7/users", "canvas"))?.listFound,
    ).toBeFalsy();
  });

  it("Moodle: the assignment index or timeline counts even when empty, a dashboard or sign-in page does not", async () => {
    const index = `<body id="page-mod-assign-index" class="path-mod-assign"><div class="page-header-headings"><h1>Sample Course 101</h1></div><div class="alert">There are no assignments</div></body>`;
    expect(
      (await read(index, "https://m.example/mod/assign/index.php?id=2", "moodle"))?.listFound,
    ).toBe(true);
    const timeline =
      '<body id="page-my-index" class="path-my"><div data-region="timeline-view"></div></body>';
    expect((await read(timeline, "https://m.example/my/", "moodle"))?.listFound).toBe(true);
    const home = '<body id="page-site-index" class="path-site"><h1>Welcome</h1></body>';
    expect((await read(home, "https://m.example/", "moodle"))?.listFound).toBeFalsy();
    expect(
      (await read("<h1>Log in</h1>", "https://m.example/login/index.php", "moodle"))?.listFound,
    ).toBeFalsy();
  });

  it("Blackboard: empty My Grades, content folders and calendar JSON count; Ultra, sign-in and error bodies do not", async () => {
    const grades = "https://b.example/webapps/bb-mygrades-bb_bb60/myGrades?course_id=_9_1";
    const page = (inner: string) => `<h1>Sample Course 101</h1>${inner}`;
    expect(
      (await read(page('<div id="grades_wrapper"></div>'), grades, "blackboard"))?.listFound,
    ).toBe(true);
    const folder =
      "https://b.example/webapps/blackboard/content/listContent.jsp?course_id=_9_1&content_id=_5_1";
    expect(
      (await read(page('<ul id="content_listContainer"></ul>'), folder, "blackboard"))?.listFound,
    ).toBe(true);
    const calendar = "https://b.example/learn/api/public/v1/calendars/items?courseId=_9_1";
    expect((await read(json('{"results":[]}'), calendar, "blackboard"))?.listFound).toBe(true);
    expect((await read(json('{"status":401}'), calendar, "blackboard"))?.listFound).toBeFalsy();
    expect(
      (
        await read(
          "<div id='app'></div>",
          "https://b.example/ultra/courses/_9_1/outline",
          "blackboard",
        )
      )?.listFound,
    ).toBeFalsy();
    expect((await read("<h1>Log in</h1>", grades, "blackboard"))?.listFound).toBeFalsy();
  });

  it("Sakai: an empty assignments table counts, any other page does not", async () => {
    const table =
      '<title>Sample site: Assignments</title><table id="assignments-list"><tbody></tbody></table>';
    expect(
      (await read(table, "https://s.example/portal/site/s1/tool/t1", "sakai"))?.listFound,
    ).toBe(true);
    expect((await read("<p>Home</p>", "https://s.example/portal", "sakai"))?.listFound).toBeFalsy();
  });
});
