import { JSDOM } from "jsdom";
import { describe, expect, it } from "vitest";
import { readWebAssign } from "./webassign.js";

const now = new Date("2026-09-21T12:00:00-04:00");

function read(page: string) {
  const url = new URL("https://www.webassign.net/v4cgi/student.pl?f=assignments");
  const { document } = new JSDOM(page, { url: url.href }).window;
  return readWebAssign({ document, url, now, timeZone: "UTC" });
}

const row = (score: string, due: string) =>
  `<a id="backNavBtn" data-section-id="123">Sample Calculus II</a><table><tbody><tr data-test="assignment_456"><th scope="row"><a data-analytics="my-assignment-link" href="/web/Student/Assignment-Responses/last?dep=456&session=s">Integrals</a></th><td data-test="due">${due}</td><td data-test="score">${score}</td></tr></tbody></table>`;

describe("readWebAssign", () => {
  it("reads ids, dates and partial scores before the due date as in progress", () => {
    const { readings } = read(row("5 / 10", "Friday, September 25, 2026 at 11:59 PM EDT"));
    expect(readings[0]).toMatchObject({
      externalId: "456",
      dueAt: "2026-09-26T03:59:00.000Z",
      score: 5,
      points: 10,
      status: "in_progress",
    });
    expect(readings[0]?.url).toBe(
      "https://www.webassign.net/web/Student/Assignment-Responses/last?dep=456",
    );
  });

  it("treats a score after the due date as graded", () => {
    const { readings } = read(row("8 / 10", "Monday, September 14, 2026 at 11:59 PM EDT"));
    expect(readings[0]?.status).toBe("graded");
  });

  it("treats a full score as graded even when the due date can't be read", () => {
    const { readings } = read(row("7 / 7", "Sometime soon"));
    expect(readings[0]?.status).toBe("graded");
  });

  it("leaves a partial score's status unknown and warns when the due date can't be read", () => {
    const result = read(row("5 / 10", "Sometime soon"));
    expect(result.readings[0]?.status).toBe("unknown");
    expect(result.warnings).toContain(
      "1 deadline could not be read; check the time zone and date format.",
    );
  });

  it("reads an empty due cell as no due date, so a date it had is cleared", () => {
    expect(read(row("", "")).readings[0]?.dueAt).toBeNull();
  });

  it("reads a due cell's machine-readable time over its text", () => {
    const due = '<time datetime="2026-09-26T03:59:00Z">Fri 11:59 PM</time>';
    expect(read(row("5 / 10", due)).readings[0]?.dueAt).toBe("2026-09-26T03:59:00.000Z");
  });

  it("falls back to the home page tiles with a warning", () => {
    const tile = `<a id="backNavBtn" data-section-id="123">Sample Calculus II</a><a data-test="assignmentLink" data-assignment-id="77" href="/web/x?dep=77" aria-label="Open Quiz 3 Assignment, Due date Sep 30, 2026 at 11:59 PM EDT">x</a>`;
    const result = read(tile);
    expect(result.readings[0]).toMatchObject({
      externalId: "77",
      title: "Quiz 3",
      status: "unknown",
    });
    expect(result.warnings.join(" ")).toContain("Home shows only part");
  });
});
