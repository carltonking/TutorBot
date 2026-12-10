import { describe, expect, it } from "vitest";
import { readAssignmentPage } from "../assignment-page.js";

// Shapes follow the public documentation: Canvas's Announcements API and DiscussionTopic object,
// D2L Valence's News resource (NewsItem), and Moodle's discussion_list.mustache template.
const now = new Date("2026-12-09T12:00:00Z");
const timeZone = "America/New_York";
const json = (body: unknown, url: string, savedAs?: "canvas" | "brightspace" | "sakai") =>
  readAssignmentPage({
    // The browser shows the JSON as text, so its HTML is escaped in the page.
    html: `<html><body><pre>${JSON.stringify(body).replace(/&/g, "&amp;").replace(/</g, "&lt;")}</pre></body></html>`,
    url,
    now,
    timeZone,
    savedAs,
  });

describe("announcement readers", () => {
  it("reads Canvas announcements by their course id, with the text for telling edits", async () => {
    const result = await json(
      [
        {
          id: 41,
          title: "Exam room changed",
          message: "<p>Room 101</p><p>Bring a pencil.</p>",
          posted_at: "2026-12-08T15:00:00Z",
          html_url: "https://school.instructure.com/courses/7/discussion_topics/41",
          context_code: "course_7",
        },
      ],
      "https://school.instructure.com/api/v1/announcements?context_codes[]=course_7",
    );
    expect(result?.updates).toEqual([
      {
        courseName: "Canvas course 7",
        courseRef: { canvasCourseId: "7" },
        kind: "announcement",
        title: "Exam room changed",
        url: "https://school.instructure.com/courses/7/discussion_topics/41",
        externalId: "41",
        postedAt: new Date("2026-12-08T15:00:00Z"),
        body: "Room 101 Bring a pencil.",
      },
    ]);
  });

  it("reads Brightspace news, skipping hidden posts and dating an edit", async () => {
    const result = await json(
      [
        {
          Id: 3,
          Title: "Office hours moved",
          Body: { Text: "Now Thursday.", Html: "" },
          CreatedDate: "2026-12-07T10:00:00.000Z",
          LastModifiedDate: "2026-12-08T10:00:00.000Z",
          StartDate: "2026-12-07T10:00:00.000Z",
          IsHidden: false,
          IsPublished: true,
        },
        { Id: 4, Title: "Draft", Body: { Text: "x" }, IsHidden: true, IsPublished: true },
      ],
      "https://lms.example.edu/d2l/api/le/1.74/5/news/",
      "brightspace",
    );
    expect(result?.updates).toMatchObject([
      {
        courseRef: { orgUnitId: "5" },
        title: "Office hours moved",
        externalId: "3",
        editedAt: new Date("2026-12-08T10:00:00.000Z"),
      },
    ]);
  });

  it("reads a Moodle news forum's discussions", async () => {
    const result = await readAssignmentPage({
      html: `<html><body class="forumtype-news" id="page-mod-forum-view" class="path-mod-forum">
        <ol class="breadcrumb"><li><a href="https://moodle.example.edu/course/view.php?id=2">Fake Biology</a></li></ol>
        <table><tr class="discussion" data-region="discussion-list-item" data-discussionid="9">
          <th class="topic"><a href="https://moodle.example.edu/mod/forum/discuss.php?d=9" title="Lab safety">Lab safety</a></th>
          <td class="author"><time data-timestamp="1765281600"></time></td>
        </tr></table></body></html>`,
      url: "https://moodle.example.edu/mod/forum/view.php?id=4",
      now,
      timeZone,
      savedAs: "moodle",
    });
    expect(result?.updates).toMatchObject([
      {
        courseName: "Fake Biology",
        title: "Lab safety",
        externalId: "9",
        url: "https://moodle.example.edu/mod/forum/discuss.php?d=9",
        postedAt: new Date(1765281600 * 1000),
      },
    ]);
  });

  it("reads an empty list as no posts and no warning", async () => {
    const result = await json([], "https://lms.example.edu/d2l/api/le/1.74/5/news/", "brightspace");
    expect(result).toMatchObject({ updates: [], warnings: [] });
  });

  it("warns on a refused request instead of reading it", async () => {
    const result = await json(
      { errors: [{ message: "user authorization required" }] },
      "https://school.instructure.com/api/v1/announcements?context_codes[]=course_7",
    );
    expect(result?.updates).toEqual([]);
    expect(result?.warnings).toHaveLength(1);
  });

  it("points a course's announcements page at the JSON that lists the same posts", async () => {
    const result = await readAssignmentPage({
      html: "<html><body><h1>Announcements</h1></body></html>",
      url: "https://lms.example.edu/d2l/lms/news/main.d2l?ou=5",
      now,
      timeZone,
      savedAs: "brightspace",
    });
    expect(result?.warnings).toEqual([
      "Open https://lms.example.edu/d2l/api/le/1.74/5/news/ and call sync_assignments_page on it to read these announcements.",
    ]);
  });

  it("leaves a course's other discussions to the assignment readers", async () => {
    const result = await json(
      [],
      "https://school.instructure.com/api/v1/courses/7/discussion_topics",
      "canvas",
    );
    expect(result?.updates).toBeUndefined();
  });

  it("reads a Sakai site's announcements from its EntityBroker list, named by the site", async () => {
    const result = await json(
      {
        entityPrefix: "announcement",
        announcement_collection: [
          {
            id: "site-1:main:msg-9",
            announcementId: "msg-9",
            siteId: "site-1",
            siteTitle: "PHYS 101 Fall 2026",
            channel: "main",
            title: "Lab moved",
            body: "<p>Lab is in room 4.</p>",
            createdOn: Date.parse("2026-12-08T15:00:00Z"),
            createdByDisplayName: "Instructor",
          },
        ],
      },
      "https://sakai.school.example/direct/announcement/site/site-1.json?n=50&d=60",
      "sakai",
    );
    expect(result?.updates).toEqual([
      expect.objectContaining({
        courseName: "PHYS 101 Fall 2026",
        kind: "announcement",
        title: "Lab moved",
        externalId: "msg-9",
        postedAt: new Date("2026-12-08T15:00:00Z"),
        body: "Lab is in room 4.",
      }),
    ]);
  });

  it("points a Sakai Announcements tool page at the site's announcement list", async () => {
    const result = await readAssignmentPage({
      html: "<html><head><title>PHYS 101 : Announcements</title></head><body></body></html>",
      url: "https://sakai.school.example/portal/site/site-1/tool/tool-7",
      now,
      timeZone,
      savedAs: "sakai",
    });
    expect(result?.warnings).toEqual([
      "Open https://sakai.school.example/direct/announcement/site/site-1.json?n=50&d=60 and call sync_assignments_page on it to read these announcements.",
    ]);
  });
});
