import { JSDOM } from "jsdom";
import { describe, expect, it } from "vitest";
import { brightspaceDate, readBrightspace } from "./brightspace.js";

const url = new URL(
  "https://school.brightspace.com/d2l/lms/dropbox/user/folders_list.d2l?ou=100&isprv=0",
);
const now = new Date("2026-10-14T12:00:00Z");

// Synthetic rows with the structure of a Brightspace assignment list.
function row(
  id: string,
  completion = "Not Submitted",
  score = "- / -",
  date = "Due on Oct 15, 2026 11:59 PM",
) {
  return `<tr><th scope="row"><div class="d2l-foldername"><a href="/d2l/lms/dropbox/user/folder_submit_files.d2l?db=${id}&ou=100&session=secret">Task ${id}</a></div><div class="d2l-dates-text"><strong>${date}</strong></div></th><td>${completion}</td><td><div class="d2l-grades-score">${score}</div></td><td>Feedback: Unread</td></tr>`;
}

function read(rows: string, extra = "", source = url) {
  const page = `<a class="d2l-navigation-s-link" href="/d2l/home/100">Sample course</a><table summary="List of assignments for this course"><tbody><tr><th scope="col">Assignment</th></tr>${rows}</tbody></table>${extra}`;
  const { document } = new JSDOM(page, { url: source.href }).window;
  return readBrightspace({ document, url: source, now, timeZone: "America/New_York" });
}

describe("readBrightspace", () => {
  it("reads distinct ids, dates, scores and submission state", () => {
    const { readings } = read(
      row("1") + row("2", "1 Submission, 1 File") + row("3", "1 Submission, 1 File", "0 / 10"),
    );
    expect(readings).toHaveLength(3);
    expect(readings[0]).toMatchObject({
      courseName: "Sample course",
      externalId: "assignment:1",
      dueAt: "2026-10-16T03:59:00.000Z",
      status: "not_started",
    });
    expect(readings[1]?.status).toBe("submitted");
    expect(readings[2]).toMatchObject({ status: "graded", score: 0, points: 10 });
  });

  it("strips session parameters from deep links and keeps them on the page's own origin", () => {
    const { readings } = read(row("1"));
    expect(readings[0]?.url).toBe(
      "https://school.brightspace.com/d2l/lms/dropbox/user/folder_submit_files.d2l?db=1&ou=100",
    );
    const elsewhere = row("2").replace('href="/d2l', 'href="https://evil.test/d2l');
    expect(read(elsewhere).readings).toEqual([]);
  });

  it("imports closed assignments whose title is no longer a link", () => {
    const closed = `<tr><th scope="row"><div class="d2l-foldername"><strong>Closed homework</strong></div><div class="d2l-dates-text">Due on Oct 1, 2026 11:59 PM</div></th><td><a href="/d2l/lms/dropbox/user/folders_history.d2l?ou=100&db=42">1 Submission</a></td><td><div class="d2l-grades-score">8 / 10</div></td></tr>`;
    expect(read(closed).readings[0]).toMatchObject({
      externalId: "assignment:42",
      score: 8,
      status: "graded",
    });
  });

  it("does not mark a missing submission complete because of a zero score", () => {
    expect(read(row("1", "Not Submitted", "0 / 10")).readings[0]).toMatchObject({
      status: "not_started",
      score: 0,
    });
  });

  it("reads an availability date as no due date, never as one", () => {
    const { readings } = read(row("1", "", "", "Available until Oct 16, 2026 11:59 PM"));
    expect(readings[0]?.dueAt).toBeNull();
    expect(readings[0]?.status).toBe("unknown");
  });

  it("rejects home and submission pages with a warning", () => {
    for (const path of [
      "/d2l/home/100",
      "/d2l/lms/dropbox/user/folder_submit_files.d2l?ou=100&db=1",
    ]) {
      const result = read(row("1"), "", new URL(path, url));
      expect(result.readings).toEqual([]);
      expect(result.warnings[0]).toContain("Assignments");
    }
  });

  it("points a page that is not a list to the assignment lists of the courses it links to", () => {
    const home = new URL("/d2l/home", url);
    const { document } = new JSDOM(
      '<a href="/d2l/home/100">Biology</a><a href="https://other.example/d2l/home/7">Elsewhere</a>',
      { url: home.href },
    ).window;
    const result = readBrightspace({ document, url: home, now, timeZone: "UTC" });
    expect(result.warnings[1]).toBe(
      "Assignment lists of the courses this page links to: https://school.brightspace.com/d2l/lms/dropbox/user/folders_list.d2l?ou=100 Their quizzes lists: https://school.brightspace.com/d2l/lms/quizzing/user/quizzes_list.d2l?ou=100",
    );
    expect(result.listFound).toBeUndefined();
  });

  it("skips wrong-course links and deduplicates ids", () => {
    expect(
      read(row("1") + row("1") + row("2").replaceAll("ou=100", "ou=200")).readings,
    ).toHaveLength(1);
  });

  it("reports pagination and unreadable deadlines", () => {
    const result = read(
      row("1", "", "", "Due on Tomorrow"),
      '<select name="gridFolders_sl_pgS0"><option>1</option><option>2</option></select>',
    );
    expect(result.readings[0]?.dueAt).toBeUndefined();
    expect(result.warnings.join(" ")).toContain("1 deadline could not be read");
    expect(result.warnings.join(" ")).toContain("Only this page");
  });

  it("says nothing about pages when the pager shows only one", () => {
    const result = read(
      row("1"),
      '<select name="gridFolders_sl_pgS0"><option selected>1</option></select>',
    );
    expect(result.warnings).toEqual([]);
  });

  it("finds the due date inside a longer dates text", () => {
    const dates = "Starts Nov 30, 2026 12:00 AM Due on Dec 8, 2026 at 11:59 PM Ends Dec 10, 2026";
    expect(read(row("1", "", "", dates)).readings[0]?.dueAt).toBe("2026-12-09T04:59:00.000Z");
  });

  it("counts a date in wording it doesn't know as unreadable", () => {
    const result = read(row("1", "", "", "Échéance le 8 déc. 2026 23 h 59"));
    expect(result.readings[0]?.dueAt).toBeUndefined();
    expect(result.warnings).toContain(
      "1 deadline could not be read; check the time zone and date format.",
    );
  });

  it("never reads a category header as an assignment", () => {
    const category = '<tr><th scope="row" colspan="4"><strong>Weekly debriefs</strong></th></tr>';
    expect(read(category + row("1")).readings.map((reading) => reading.title)).toEqual(["Task 1"]);
  });
});

const quizUrl = new URL(
  "https://school.brightspace.com/d2l/lms/quizzing/user/quizzes_list.d2l?ou=100&isprv=0",
);

// Synthetic rows with the structure of a Brightspace quizzes list.
function quizRow(id: string, date = "Due on Oct 15, 2026 11:59 PM", score = "") {
  return `<tr><th scope="row"><a class="d2l-link" href="/d2l/lms/quizzing/user/quiz_summary.d2l?qi=${id}&ou=100&session=secret">Quiz ${id}</a><div class="d2l-dates-text"><strong>${date}</strong></div></th><td><div class="d2l-grades-score">${score}</div></td></tr>`;
}

function readQuizzes(rows: string, extra = "", source = quizUrl) {
  const page = `<a class="d2l-navigation-s-link" href="/d2l/home/100">Sample course</a><table summary="List of quizzes for this course"><tbody><tr><th scope="col">Quiz</th></tr>${rows}</tbody></table>${extra}`;
  const { document } = new JSDOM(page, { url: source.href }).window;
  return readBrightspace({ document, url: source, now, timeZone: "America/New_York" });
}

describe("readBrightspace quizzes list", () => {
  it("reads each quiz as a quiz with its id, due date, score and a clean link", () => {
    const result = readQuizzes(
      quizRow("11") + quizRow("12", "Due on Oct 20, 2026 9:00 AM", "8 / 10"),
    );
    expect(result.listFound).toBe(true);
    expect(result.listComplete).toBe(true);
    expect(result.readings).toHaveLength(2);
    expect(result.readings[0]).toMatchObject({
      platform: "brightspace",
      courseName: "Sample course",
      externalId: "quiz:11",
      type: "quiz",
      dueAt: "2026-10-16T03:59:00.000Z",
      url: "https://school.brightspace.com/d2l/lms/quizzing/user/quiz_summary.d2l?qi=11&ou=100",
    });
    expect(result.readings[1]).toMatchObject({ status: "graded", score: 8, points: 10 });
  });

  it("skips other courses and other sites, and deduplicates ids", () => {
    const other = quizRow("13").replaceAll("ou=100", "ou=200");
    const elsewhere = quizRow("14").replace('href="/d2l', 'href="https://evil.test/d2l');
    expect(readQuizzes(quizRow("11") + quizRow("11") + other + elsewhere).readings).toHaveLength(1);
  });

  it("says a list with a pager is not whole, and an empty one has no quizzes", () => {
    const paged = readQuizzes(
      quizRow("11"),
      '<select name="gridQuizzes_sl_pgS0"><option>1</option><option>2</option></select>',
    );
    expect(paged.listComplete).toBe(false);
    const empty = readQuizzes("");
    expect(empty.listFound).toBe(true);
    expect(empty.warnings).toContain("No accessible assignments were found on this page.");
  });

  it("does not read the assignments table on the quizzes page", () => {
    const { document } = new JSDOM(
      `<a class="d2l-navigation-s-link" href="/d2l/home/100">Sample course</a><table summary="List of assignments for this course">${row("1")}</table>`,
      { url: quizUrl.href },
    ).window;
    const result = readBrightspace({ document, url: quizUrl, now, timeZone: "UTC" });
    expect(result.readings).toEqual([]);
    expect(result.listFound).toBeUndefined();
  });
});

describe("brightspaceDate", () => {
  it("uses the given zone and resolves daylight saving per deadline", () => {
    expect(brightspaceDate("Due on Oct 15, 2026 11:59 PM", "America/New_York")).toBe(
      "2026-10-16T03:59:00.000Z",
    );
    expect(brightspaceDate("Due on Dec 15, 2026 11:59 PM", "America/New_York")).toBe(
      "2026-12-16T04:59:00.000Z",
    );
    expect(brightspaceDate("Due on Dec 15, 2026 12:00 AM", "America/Los_Angeles")).toBe(
      "2026-12-15T08:00:00.000Z",
    );
  });

  it("rejects ambiguous formats, impossible dates and invalid zones", () => {
    for (const raw of [
      "Tomorrow",
      "Oct 15, 2026 noon",
      "Feb 30, 2026 11:59 PM",
      "Mar 8, 2026 2:30 AM",
    ]) {
      expect(brightspaceDate(raw, "America/New_York")).toBeUndefined();
    }
    expect(brightspaceDate("Oct 15, 2026 11:59 PM", "invalid")).toBeUndefined();
  });

  it("does not count Not Completed or Unsubmitted as submitted", () => {
    for (const completion of ["Not Completed", "Unsubmitted"]) {
      expect(read(row("1", completion)).readings[0]?.status).toBe("not_started");
    }
  });
});
