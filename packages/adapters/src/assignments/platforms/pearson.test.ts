import { JSDOM } from "jsdom";
import { describe, expect, it } from "vitest";
import { readPearson, zonedPearsonDate } from "./pearson.js";

function read(page: string) {
  const url = new URL("https://mylab.pearson.com/Student/DoAssignments.aspx?view=all");
  const { document } = new JSDOM(page, { url: url.href }).window;
  return readPearson({
    document,
    url,
    now: new Date("2026-09-21T12:00:00-04:00"),
    timeZone: "America/New_York",
  });
}

const footer =
  '<footer id="masterfooter">This course (OB Fall 2026) is based on Sample Book</footer>';

describe("zonedPearsonDate", () => {
  it("resolves daylight saving per deadline", () => {
    expect(zonedPearsonDate("09/25/2611:59pm", "America/New_York")).toBe(
      "2026-09-26T03:59:00.000Z",
    );
    expect(zonedPearsonDate("12/11/2611:59pm", "America/New_York")).toBe(
      "2026-12-12T04:59:00.000Z",
    );
  });

  it("rejects impossible dates, skipped hours and unknown zones", () => {
    expect(zonedPearsonDate("02/30/26 11:59pm", "America/New_York")).toBeUndefined();
    expect(zonedPearsonDate("03/08/26 2:30am", "America/New_York")).toBeUndefined();
    expect(zonedPearsonDate("09/25/26 11:59pm", "invalid")).toBeUndefined();
  });
});

describe("readPearson", () => {
  it("keeps the id and term but never a javascript launch link", () => {
    const page = `<table id="ctl00_ctl00_InsideForm_MasterContent_gridAssignments"><tbody><tr><td>09/25/26<br>11:59pm</td><th scope="row"><span>Quiz</span><a href="javascript:doTest(123, false, 'Quiz');">Chapter 4 Quiz</a></th><td>0 of 1</td><td></td></tr></tbody></table>${footer}`;
    const { readings } = read(page);
    expect(readings[0]).toMatchObject({
      externalId: "123",
      type: "quiz",
      term: "Fall 2026",
      status: "unknown",
      dueAt: "2026-09-26T03:59:00.000Z",
    });
    expect(readings[0]?.url).toBeUndefined();
  });

  it("reads expanded percentages, including zero, with ids from the score cell", () => {
    const rows = [0, 96.15]
      .map(
        (score, i) =>
          `<tr><td>09/18/26<br>11:59pm</td><th scope="row"><span>Quiz</span><a class="plainlink">Ch ${i + 1} Quiz</a></th><td>1 of 1</td><td><div id="Q_${123 + i}_IVF_4_False"><span>${score}%</span></div></td></tr>`,
      )
      .join("");
    const result = read(
      `<table summary="Assignments in your course"><tbody>${rows}</tbody></table>${footer}`,
    );
    expect(result.readings.map((r) => [r.externalId, r.status])).toEqual([
      ["123", "graded"],
      ["124", "graded"],
    ]);
    expect(result.warnings).toEqual([]);
  });
});
