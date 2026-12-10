import { describe, expect, it } from "vitest";
import { listsReadSince, storedAssignmentSyncLists } from "./assignment-sync-sites.js";

describe("stored sync lists", () => {
  it("drops a session parameter and per-visit timestamps from keys stored before they were dropped", () => {
    const lists = storedAssignmentSyncLists({
      id: "s1",
      lists: [
        {
          key: "webassign.net/v4cgi/student.pl?UserPass=SECRET&course=9&x=1",
          readAt: "2026-10-14T10:00:00.000Z",
          complete: false,
        },
        {
          key: "webassign.net/v4cgi/student.pl?course=9&t=2",
          readAt: "2026-10-14T11:00:00.000Z",
          complete: true,
        },
        {
          key: "lms.example.edu/d2l/lms/dropbox/user/folders_list.d2l?ou=7",
          readAt: "2026-10-14T09:00:00.000Z",
          complete: true,
        },
      ],
    });
    // The two WebAssign reads are one list now, as the newest read left it.
    expect(lists).toEqual([
      {
        key: "webassign.net/v4cgi/student.pl?course=9",
        readAt: "2026-10-14T11:00:00.000Z",
        complete: true,
      },
      {
        key: "lms.example.edu/d2l/lms/dropbox/user/folders_list.d2l?ou=7",
        readAt: "2026-10-14T09:00:00.000Z",
        complete: true,
      },
    ]);
    expect(JSON.stringify(lists)).not.toContain("SECRET");
    expect(listsReadSince(lists, new Date("2026-10-14T10:30:00.000Z"))).toEqual(
      new Set(["webassign.net/v4cgi/student.pl?course=9"]),
    );
  });
});
