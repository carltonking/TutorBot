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

describe("parseDate refuses text it cannot read exactly", () => {
  it("returns undefined for words, impossible dates and loose text", () => {
    for (const raw of [
      "Due soon 2026 EST",
      "Tomorrow 2026 Z",
      "2026 Z",
      "Jan 2026 EST",
      "Feb 30, 2026 11:59 PM EST",
      "2026-02-30T10:00:00Z",
      "Sep 20, 2026 25:00 EDT",
      "Sep 20, 2026 13:00 PM EDT",
    ]) {
      expect(parseDate(raw)).toBeUndefined();
    }
  });

  it("still reads midnight and noon", () => {
    expect(parseDate("Sep 20, 2026 at 12:00 AM EDT")).toBe("2026-09-20T04:00:00.000Z");
    expect(parseDate("Friday, September 25, 2026 at 12:00 PM EDT")).toBe(
      "2026-09-25T16:00:00.000Z",
    );
  });
});

describe("parseStatus never counts negatives as done", () => {
  it("keeps not submitted, unsubmitted, missing and not graded out of submitted and graded", () => {
    expect(parseStatus("Unsubmitted")).toBe("not_started");
    expect(parseStatus("Missing")).toBe("missing");
    expect(parseStatus("Not completed")).toBe("not_started");
    expect(parseStatus("0 / 10 not graded")).not.toBe("graded");
    expect(parseStatus("Ungraded")).not.toBe("graded");
    expect(parseStatus("Submitted, not graded yet")).toBe("submitted");
    expect(parseStatus("Submitted")).toBe("submitted");
    expect(parseStatus("Graded")).toBe("graded");
  });
});

describe("parseStatus on the words platforms use", () => {
  it("reads missing, handed-in, excused, not-yet-graded and 'out of' scores", () => {
    expect(
      [
        "Overdue",
        "Past Due",
        "Turned in",
        "Complete",
        "Excused",
        "Not yet graded",
        "8 out of 10",
      ].map(parseStatus),
    ).toEqual(["missing", "missing", "submitted", "submitted", "excused", "unknown", "graded"]);
    expect(parseStatus("Submitted, past due")).toBe("submitted");
  });

  it("reads late as still to do, unless it was handed in or graded", () => {
    expect(
      ["Late", "No Submission, Late", "Submitted late", "8 / 10 Late"].map(parseStatus),
    ).toEqual(["late", "late", "submitted", "graded"]);
    expect(parseStatus("Late submissions accepted")).toBe("unknown");
    expect(parseScore("8 out of 10")).toEqual({ score: 8, points: 10 });
  });
});

describe("parseDate with the zone a page shows its times in", () => {
  const zone = "America/New_York";

  it("drops the label and trailing text, and reads a region's zone with its daylight saving", () => {
    expect(parseDate("Due: Dec 8, 2026 11:59 PM ET", "UTC")).toBe("2026-12-09T04:59:00.000Z");
    expect(parseDate("Dec 8, 2026 11:59 PM PST (Late submission available)", zone)).toBe(
      "2026-12-09T07:59:00.000Z",
    );
  });

  it("reads a 24-hour time with no zone in the given zone", () => {
    expect(parseDate("Tuesday, 8 December 2026 23:59", zone)).toBe("2026-12-09T04:59:00.000Z");
  });

  it("never guesses an unknown zone, or a numeric day and month on a page with no language", () => {
    expect(parseDate("Dec 8, 2026 11:59 PM XYZT", zone)).toBeUndefined();
    expect(parseDate("08/12/2026 23:59", zone)).toBeUndefined();
  });

  it("reads a numeric date in the page language's order, or when only one order is possible", () => {
    expect(parseDate("12/08/2026 11:59 PM", zone, "en-US")).toBe("2026-12-09T04:59:00.000Z");
    expect(parseDate("08/12/2026 23:59", zone, "en-GB")).toBe("2026-12-09T04:59:00.000Z");
    expect(parseDate("31/12/2026 23:59", zone)).toBe("2027-01-01T04:59:00.000Z");
    expect(parseDate("08.12.2026 23:59", zone)).toBe("2026-12-09T04:59:00.000Z");
  });

  it("reads a year-first date with slashes", () => {
    expect(parseDate("2026/12/08 23:59", zone)).toBe("2026-12-09T04:59:00.000Z");
  });

  it("reads German, French and Spanish month names and time words", () => {
    expect(parseDate("8. Dezember 2026 23:59", zone)).toBe("2026-12-09T04:59:00.000Z");
    expect(parseDate("8 déc. 2026 23 h 59", zone)).toBe("2026-12-09T04:59:00.000Z");
    expect(parseDate("8 de diciembre de 2026 23:59", zone)).toBe("2026-12-09T04:59:00.000Z");
  });

  it("reads European and Australian zone words and GMT offsets", () => {
    expect(parseDate("Dec 8, 2026 11:59 PM CET", zone)).toBe("2026-12-08T22:59:00.000Z");
    expect(parseDate("Dec 8, 2026 11:59 PM AEDT", zone)).toBe("2026-12-08T12:59:00.000Z");
    expect(parseDate("Dec 8, 2026 23:59 GMT+1", zone)).toBe("2026-12-08T22:59:00.000Z");
  });

  it("reads IST in the student's zone when it is one that writes IST, and as India's otherwise", () => {
    expect(parseDate("Dec 8, 2026 11:59 PM IST", zone)).toBe("2026-12-08T18:29:00.000Z");
    expect(parseDate("Jul 8, 2026 11:59 PM IST", "Europe/Dublin")).toBe("2026-07-08T22:59:00.000Z");
  });

  it("reads a date with no time as due at the end of that day, but not one followed by more words", () => {
    expect(parseDate("Dec 8, 2026", zone)).toBe("2026-12-09T04:59:00.000Z");
    expect(parseDate("Dec 8, 2026 noon", zone)).toBeUndefined();
  });
});

describe("safeAssignmentUrl ports", () => {
  it("refuses a non-standard port", () => {
    expect(
      safeAssignmentUrl("https://www.gradescope.com:8443/courses/1", "gradescope"),
    ).toBeUndefined();
    expect(safeAssignmentUrl("https://www.gradescope.com/courses/1", "gradescope")).toBeDefined();
  });
});
