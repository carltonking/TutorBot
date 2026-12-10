import { describe, expect, it } from "vitest";
import { readAssignmentPage } from "./assignment-page.js";

const base = { now: new Date("2026-10-14T12:00:00Z"), timeZone: "America/New_York" };

describe("readAssignmentPage", () => {
  it("returns undefined for a site no parser recognises", async () => {
    expect(
      await readAssignmentPage({ ...base, html: "<h1>Hi</h1>", url: "https://example.com/" }),
    ).toBeUndefined();
    expect(await readAssignmentPage({ ...base, html: "", url: "not a url" })).toBeUndefined();
  });

  it("detects Gradescope by host and reads it", async () => {
    const html =
      '<h1>Sample</h1><table id="assignments-student-table"><tbody><tr><th scope="row">PS 1</th><td class="submissionStatus">1 / 2</td></tr></tbody></table>';
    const result = await readAssignmentPage({
      ...base,
      html,
      url: "https://www.gradescope.com/courses/9",
    });
    expect(result?.platform).toBe("gradescope");
    expect(result?.readings[0]?.status).toBe("graded");
  });

  it("detects MindTap by the marker and plain Cengage without it", async () => {
    const url = "https://ng.cengage.com/index.html?deploymentId=1";
    expect(
      (await readAssignmentPage({ ...base, html: '<div id="mtevo-ui"></div>', url }))?.platform,
    ).toBe("mindtap");
    expect((await readAssignmentPage({ ...base, html: "<h1>Sample</h1>", url }))?.platform).toBe(
      "cengage",
    );
  });

  it("reads Brightspace on any https school host and warns on its home page", async () => {
    const html = `<a class="d2l-navigation-s-link" href="/d2l/home/5">Sample course</a><table summary="List of assignments for this course"><tr><th scope="row"><a href="/d2l/lms/dropbox/user/folder_submit_files.d2l?db=9&ou=5">HW</a><div class="d2l-dates-text">Due on Oct 15, 2026 11:59 PM</div></th><td>Not Submitted</td></tr></table>`;
    const url = "https://learn.example-college.edu/d2l/lms/dropbox/user/folders_list.d2l?ou=5";
    const result = await readAssignmentPage({ ...base, html, url });
    expect(result?.platform).toBe("brightspace");
    expect(result?.readings[0]).toMatchObject({
      dueAt: "2026-10-16T03:59:00.000Z",
      url: "https://learn.example-college.edu/d2l/lms/dropbox/user/folder_submit_files.d2l?db=9&ou=5",
    });
    const home = await readAssignmentPage({
      ...base,
      html,
      url: "https://school.brightspace.com/d2l/home/5",
    });
    expect(home?.readings).toEqual([]);
    expect(home?.warnings.length).toBeGreaterThan(0);
  });

  it("reads a Brightspace quizzes list on any https school host", async () => {
    const html = `<a class="d2l-navigation-s-link" href="/d2l/home/5">Sample course</a><table summary="List of quizzes for this course"><tr><th scope="row"><a href="/d2l/lms/quizzing/user/quiz_summary.d2l?qi=3&ou=5">Quiz A</a><div class="d2l-dates-text">Due on Oct 15, 2026 11:59 PM</div></th></tr></table>`;
    const url = "https://learn.example-college.edu/d2l/lms/quizzing/user/quizzes_list.d2l?ou=5";
    const result = await readAssignmentPage({ ...base, html, url });
    expect(result?.platform).toBe("brightspace");
    expect(result?.listFound).toBe(true);
    expect(result?.readings[0]).toMatchObject({ externalId: "quiz:3", type: "quiz" });
  });

  // Hostile pages are refused before jsdom reads them: jsdom alone took about 8 seconds on 5,000
  // nested tags and 7 seconds on 20 MB of text. An empty list with a warning means it never did.
  it("refuses a deeply nested page quickly, with a warning", async () => {
    const result = await readAssignmentPage({
      ...base,
      html: `<h1>Sample</h1>${"<div>".repeat(5000)}hi`,
      url: "https://www.gradescope.com/courses/9",
    });
    expect(result?.readings).toEqual([]);
    expect(result?.warnings.length).toBeGreaterThan(0);
  });

  it("refuses a huge page quickly, with a warning", async () => {
    const result = await readAssignmentPage({
      ...base,
      html: `<p>${"x ".repeat(3_000_000)}`,
      url: "https://www.gradescope.com/courses/9",
    });
    expect(result?.readings).toEqual([]);
    expect(result?.warnings.length).toBeGreaterThan(0);
  });
});
