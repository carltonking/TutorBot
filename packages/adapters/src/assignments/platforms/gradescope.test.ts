import { JSDOM } from "jsdom";
import { describe, expect, it } from "vitest";
import { readGradescope } from "./gradescope.js";

// Synthetic fixture with the structure of a Gradescope course page.
const html = `<h1 class="courseHeader--title">Sample Calculus</h1><table id="assignments-student-table"><tbody>
<tr><th class="table--primaryLink" scope="row">Quiz 1</th><td class="submissionStatus"><div>No Submission</div></td><td><time aria-label="Due at May 04" class="submissionTimeChart--dueDate" datetime="2026-05-04 23:59:00 -0400">May 4</time><time aria-label="Late Due Date at May 05" datetime="2026-05-05 23:59:00 -0400">May 5</time></td></tr>
<tr><th scope="row"><a href="/courses/100/assignments/200/submissions/300?token=x#top">PS 1</a></th><td class="submissionStatus">0.0 / 25.0</td><td></td></tr></tbody></table>`;

function read(page: string, address = "https://www.gradescope.com/courses/100") {
  const url = new URL(address);
  const { document } = new JSDOM(page, { url: url.href }).window;
  return readGradescope({ document, url, now: new Date("2026-09-21T00:00:00Z"), timeZone: "UTC" });
}

describe("readGradescope", () => {
  it("reads deadlines, a missing submission, a zero grade and ids", () => {
    const { readings } = read(html);
    expect(readings).toHaveLength(2);
    expect(readings[0]).toMatchObject({
      platform: "gradescope",
      courseName: "Sample Calculus",
      type: "quiz",
      dueAt: "2026-05-05T03:59:00.000Z",
      status: "not_started",
    });
    expect(readings[0]?.url).toBeUndefined();
    expect(readings[1]).toMatchObject({
      externalId: "200",
      score: 0,
      points: 25,
      status: "graded",
    });
    expect(readings[1]?.url).toBe(
      "https://www.gradescope.com/courses/100/assignments/200/submissions/300",
    );
  });

  it("reads a closed row's id from a button anywhere in the row", () => {
    const closed = `<h1>Sample Calculus</h1><table id="assignments-student-table"><tbody><tr><th scope="row">PS 3</th><td class="submissionStatus">No Submission</td><td><button data-assignment-id="201">Request regrade</button></td></tr></tbody></table>`;
    expect(read(closed).readings[0]?.externalId).toBe("201");
  });

  it("warns instead of guessing on a page that is not a course list", () => {
    const result = read("<h1>Log in</h1>", "https://www.gradescope.com/login");
    expect(result.readings).toEqual([]);
    expect(result.warnings.length).toBeGreaterThan(0);
  });
});
