import { describe, expect, it } from "vitest";
import { readAssignmentPage } from "./assignment-page.js";

// Sakai: chef_assignments_list_assignments.vm in the Sakai repository (table#assignments-list,
// td[headers=title|status|grade|dueDate]). Schoology and Google Classroom publish no templates:
// their fixtures are plain rows around links of the documented shape.
const now = new Date("2026-12-01T12:00:00Z");
const timeZone = "America/New_York";
const base = { now, timeZone };

const sakaiRow = (id: string, title: string, status: string, grade: string, dueDate: string) =>
  `<tr><td headers="title" scope="row"><strong><a name="asnActionLink" href="/portal/site/s1/tool/t1?assignmentReference=%2Fassignment%2Fa%2Fs1%2F${id}&amp;panel=Main&amp;sakai_action=doView_submission&amp;sakai.session=secret">${title}</a></strong></td><td headers="status">${status}</td><td headers="grade"><span>${grade}</span></td><td headers="openDate">Nov 1, 2026 9:00 am</td><td headers="dueDate"><span class="highlight">${dueDate}</span></td></tr>`;
const sakaiPage = (rows: string, extra = "") =>
  `<html><head><title>Sample site: Assignments</title></head><body>${extra}<table id="assignments-list" class="table"><thead><tr><th id="title">Title</th></tr></thead><tbody>${rows}</tbody></table></body></html>`;
const sakaiUrl = "https://sakai.school.example/portal/site/s1/tool/t1";

describe("Sakai assignments list", () => {
  it("counts a site with no assignments, shown as a banner, as an empty list", async () => {
    const result = await readAssignmentPage({
      ...base,
      html: `<html><head><title>Assignments - Sample Site</title></head><body><div class="sakai-table-pagerContainer"></div><div class="sak-banner-info">There are currently no assignments at this location.</div></body></html>`,
      url: sakaiUrl,
      savedAs: "sakai",
    });
    expect(result).toMatchObject({ readings: [], listFound: true });
  });

  it("reads title, id, status, score and the due date, and drops session parameters", async () => {
    const html = sakaiPage(
      sakaiRow("aaaaaaaa-1111", "Essay 1", "Not Started", "-", "Dec 8, 2026 11:59 pm") +
        sakaiRow("bbbbbbbb-2222", "Lab 2", "Returned", "8.0/10.0", "Nov 20, 2026 11:59 pm"),
    );
    const result = await readAssignmentPage({ ...base, html, url: sakaiUrl, savedAs: "sakai" });
    expect(result?.platform).toBe("sakai");
    expect(result?.readings[0]).toMatchObject({
      externalId: "assignment:aaaaaaaa-1111",
      courseName: "Sample site",
      status: "not_started",
      dueAt: "2026-12-09T04:59:00.000Z",
    });
    expect(result?.readings[0]?.url).not.toContain("sakai.session");
    expect(result?.readings[1]).toMatchObject({ status: "graded", score: 8, points: 10 });
  });

  it("is recognised by the table on a site saved as other, and warns about a pager", async () => {
    const html = sakaiPage(
      sakaiRow("aaaaaaaa-1111", "Essay 1", "Not Started", "-", "Dec 8, 2026 11:59 pm"),
      '<div class="sakai-table-pagerContainer"><a href="#">Next</a></div>',
    );
    const result = await readAssignmentPage({ ...base, html, url: sakaiUrl, savedAs: "other" });
    expect(result?.platform).toBe("sakai");
    expect(result?.warnings.join(" ")).toMatch(/Only this page/);
  });

  it("warns on an empty list, an unreadable date and a page with no list", async () => {
    expect(
      (
        await readAssignmentPage({ ...base, html: sakaiPage(""), url: sakaiUrl, savedAs: "sakai" })
      )?.warnings.join(" "),
    ).toMatch(/No assignments/);
    const odd = await readAssignmentPage({
      ...base,
      html: sakaiPage(sakaiRow("aaaaaaaa-1111", "E", "", "", "8 Dezember 2026 23:59")),
      url: sakaiUrl,
      savedAs: "sakai",
    });
    expect(odd?.warnings.join(" ")).toMatch(/could not be read/);
    expect(
      (await readAssignmentPage({ ...base, html: "<p>Home</p>", url: sakaiUrl, savedAs: "sakai" }))
        ?.warnings[0],
    ).toMatch(/Assignments tool/);
  });
});

const schoologyPage = `<html><head><title>Sample Course | Schoology</title></head><body><ul class="upcoming">
<li><a href="/assignment/101/info?token=abc">Reading response</a> <span>Due tomorrow at 11:59pm</span></li>
<li><a href="/assignment/102">Chapter 3 quiz</a> <span>Due Dec 8, 2026 9:00 AM</span> <span>8 / 10</span></li>
<li><a href="/course/5/materials">Materials</a></li>
</ul></body></html>`;

describe("Schoology", () => {
  it("reads assignment links with relative and absolute dates, scores, and no session parameters", async () => {
    const result = await readAssignmentPage({
      ...base,
      html: schoologyPage,
      url: "https://app.schoology.com/home",
    });
    expect(result?.platform).toBe("schoology");
    expect(result?.readings.map((r) => [r.externalId, r.title, r.dueAt, r.status])).toEqual([
      ["assignment:101", "Reading response", "2026-12-03T04:59:00.000Z", "unknown"],
      ["assignment:102", "Chapter 3 quiz", "2026-12-08T14:00:00.000Z", "graded"],
    ]);
    expect(result?.readings[0]?.url).toBe("https://app.schoology.com/assignment/101/info");
  });

  it("reads a district domain by the saved platform, and warns when no assignment link is there", async () => {
    const vanity = await readAssignmentPage({
      ...base,
      html: schoologyPage,
      url: "https://lms.district.example/home",
      savedAs: "schoology",
    });
    expect(vanity?.readings).toHaveLength(2);
    const empty = await readAssignmentPage({
      ...base,
      html: "<p>Home</p>",
      url: "https://lms.district.example/home",
      savedAs: "schoology",
    });
    expect(empty?.warnings.join(" ")).toMatch(/No assignment links/);
  });

  it("reads No due date as no due date, not as a date it could not read", async () => {
    const result = await readAssignmentPage({
      ...base,
      html: '<ul><li><a href="/assignment/103">Free write</a> <span>No due date</span></li></ul>',
      url: "https://app.schoology.com/home",
    });
    expect(result?.readings[0]?.dueAt).toBeNull();
    expect(result?.warnings).toEqual([]);
  });
});

const classroomPage = `<html><head><title>Sample Class - Google Classroom</title></head><body><div role="list">
<div role="listitem"><a href="/u/0/c/Y2xhc3M/a/YXNzaWdu1/details">Poster draft</a><div>Due Dec 8, 11:59 PM</div><div>Assigned</div></div>
<div role="listitem"><a href="/c/Y2xhc3M/a/YXNzaWdu2/details">Lab notes</a><div>Missing</div></div>
<div role="listitem"><a href="/c/Y2xhc3M/a/YXNzaWdu3/details">Quiz 1</a><div>Turned in</div></div>
<a href="/c/Y2xhc3M/m/abc">Not an assignment</a>
</div></body></html>`;

describe("Google Classroom", () => {
  it("reads assignment links and the words in their rows", async () => {
    const result = await readAssignmentPage({
      ...base,
      html: classroomPage,
      url: "https://classroom.google.com/u/0/todo",
    });
    expect(result?.platform).toBe("google_classroom");
    expect(result?.readings.map((r) => [r.externalId, r.status, r.dueAt])).toEqual([
      ["assignment:YXNzaWdu1", "not_started", "2026-12-09T04:59:00.000Z"],
      ["assignment:YXNzaWdu2", "missing", undefined],
      ["assignment:YXNzaWdu3", "submitted", undefined],
    ]);
    expect(result?.readings[0]?.courseName).toBe("Sample Class");
  });

  it("reads No due date as no due date, not as a date it could not read", async () => {
    const result = await readAssignmentPage({
      ...base,
      html: classroomPage.replace("Due Dec 8, 11:59 PM", "No due date"),
      url: "https://classroom.google.com/u/0/todo",
    });
    expect(result?.readings[0]?.dueAt).toBeNull();
    expect(result?.warnings).toEqual([]);
  });

  it("says the model path should read a page the scripts have not drawn", async () => {
    const result = await readAssignmentPage({
      ...base,
      html: "<div id='app'></div>",
      url: "https://classroom.google.com/u/0/c/abc",
    });
    expect(result?.readings).toEqual([]);
    expect(result?.warnings.join(" ")).toMatch(/Read the page yourself/);
  });
});
