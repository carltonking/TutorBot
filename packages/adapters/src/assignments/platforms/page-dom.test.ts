import { describe, expect, it } from "vitest";
import {
  courseFields,
  parseDate,
  parseScore,
  parseStatus,
  safeAssignmentUrl,
  zonedWallTime,
} from "./page-dom.js";

describe("parseDate", () => {
  it("maps US zone abbreviations to fixed offsets", () => {
    expect(parseDate("Oct 15, 2026 at 11:59 PM MDT")).toBe("2026-10-16T05:59:00.000Z");
    expect(parseDate("Dec 1, 2026 at 11:59 PM MST")).toBe("2026-12-02T06:59:00.000Z");
  });

  it("reads Gradescope's offset format and refuses dates without a zone or year", () => {
    expect(parseDate("2026-05-04 23:59:00 -0400")).toBe("2026-05-05T03:59:00.000Z");
    expect(parseDate("Oct 15, 2026 11:59 PM")).toBeUndefined();
    expect(parseDate("Oct 15 at 11:59 PM EDT")).toBeUndefined();
  });
});

describe("parseScore and parseStatus", () => {
  it("keeps a zero score and ignores a zero denominator", () => {
    expect(parseScore("0.0 / 25.0")).toEqual({ score: 0, points: 25 });
    expect(parseScore("3 / 0")).toEqual({});
  });

  it("treats a score as graded and 'not submitted' as not started", () => {
    expect(parseStatus("0 / 10")).toBe("graded");
    expect(parseStatus("Not Submitted")).toBe("not_started");
  });
});

describe("zonedWallTime", () => {
  const wall = { year: 2026, month: 3, day: 8, hour: 2, minute: 30 };

  it("rejects a time skipped by daylight saving, an impossible day and an unknown zone", () => {
    expect(zonedWallTime(wall, "America/New_York")).toBeUndefined();
    expect(zonedWallTime({ ...wall, month: 2, day: 30 }, "America/New_York")).toBeUndefined();
    expect(zonedWallTime({ ...wall, hour: 12 }, "not/a-zone")).toBeUndefined();
  });
});

describe("courseFields", () => {
  it("adds a course code and term only when the name has them", () => {
    expect(courseFields("MATH-UA 122 Calculus Fall 2026")).toEqual({
      courseName: "MATH-UA 122 Calculus Fall 2026",
      courseCode: "MATH-UA 122",
      term: "Fall 2026",
    });
    expect(courseFields("Sample course")).toEqual({ courseName: "Sample course" });
  });
});

describe("safeAssignmentUrl", () => {
  it("keeps only listed query parameters and drops the fragment", () => {
    expect(
      safeAssignmentUrl("https://www.webassign.net/x?dep=4&session=secret&f=a#top", "webassign"),
    ).toBe("https://www.webassign.net/x?dep=4&f=a");
  });

  it("refuses other sites, look-alike hosts, plain http and login details", () => {
    for (const raw of [
      "https://evil.test/x",
      "https://gradescope.com.evil.test/x",
      "http://www.gradescope.com/x",
      "https://user:pw@www.gradescope.com/x",
    ]) {
      expect(safeAssignmentUrl(raw, "gradescope")).toBeUndefined();
    }
  });

  it("keeps a Brightspace link only on the page's own origin", () => {
    const own = "https://school.brightspace.com";
    expect(safeAssignmentUrl(`${own}/d2l/x?db=1&ou=2&token=t`, "brightspace", own)).toBe(
      `${own}/d2l/x?db=1&ou=2`,
    );
    expect(
      safeAssignmentUrl("https://other.brightspace.com/d2l/x", "brightspace", own),
    ).toBeUndefined();
  });
});
