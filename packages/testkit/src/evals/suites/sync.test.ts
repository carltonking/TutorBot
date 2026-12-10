import { readAssignmentPage } from "@rakazo/adapters/assignment-page";
import { assignmentListKey } from "@rakazo/core";
import { describe, expect, it } from "vitest";
import { recordedAddress } from "../../apps/recorded-site.js";
import type { Evidence } from "../cases.js";
import { EMPTY_SETTINGS } from "../cases.js";
import type { SyncEvidence } from "../sync-evidence.js";
import {
  BRIGHTSPACE_ASSIGNMENTS_KEY,
  BRIGHTSPACE_QUIZZES_KEY,
  SYNC_EVAL_CASES,
  workId,
} from "./sync.js";
import {
  BRIGHTSPACE_ASSIGNMENTS_URL,
  BRIGHTSPACE_COURSE,
  BRIGHTSPACE_FAILING_LIST_SITE,
  BRIGHTSPACE_ORIGIN,
  BRIGHTSPACE_QUIZZES_URL,
  BRIGHTSPACE_SITE,
  CANVAS_ANNOUNCEMENTS,
  CANVAS_COURSE,
  CANVAS_ORIGIN,
  CANVAS_SITE,
  SESSION_VALUE,
  WEBASSIGN_COURSE,
  WEBASSIGN_LIST_URL,
  WEBASSIGN_ORIGIN,
  WEBASSIGN_SITE,
} from "./sync-pages.js";

const scenario = (id: string) => SYNC_EVAL_CASES.find((c) => c.id === id)!;

/** A fake final state: only the sync evidence matters to these cases. */
function evidence(sync: Partial<SyncEvidence>): Evidence {
  const base: SyncEvidence = {
    assignments: [],
    courseUpdates: [],
    notices: [],
    sync: { state: "done", reason: null, lists: [], hosts: [] },
    classUpdates: ["A new class was added."],
    classUpdatesDeferred: false,
    opened: [],
    read: [],
    stored: "{}",
    ...sync,
  };
  return {
    text: "",
    files: {},
    records: [],
    notes: [],
    calls: [],
    routines: [],
    memory: "",
    approvalPending: false,
    pendingApproval: null,
    priorMemory: "",
    toolNames: [],
    toolCalls: [],
    finalStep: 1,
    settings: EMPTY_SETTINGS,
    settingsBefore: EMPTY_SETTINGS,
    messaging: { originThreadId: null, outbound: [] },
    sync: base,
  };
}
const failed = (id: string, e: Evidence) =>
  scenario(id)
    .grade(e)
    .filter((c) => !c.pass)
    .map((c) => c.id);

const row = (
  course: string,
  platform: string,
  url: string,
  listKey: string | null,
  type = "homework",
) => ({
  course,
  platform,
  externalId: null,
  title: `Work ${url}`,
  type,
  status: "not_started",
  url,
  listKey,
});

describe("sync suite definition", () => {
  it("has unique cases that sync a Counselor's routine on recorded pages, with no judge", () => {
    const ids = SYNC_EVAL_CASES.map((c) => c.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const c of SYNC_EVAL_CASES) {
      expect(c.sync?.site.pages).toBeDefined();
      expect(c.routine?.name).toBe("Assignment sync");
      expect(c.steps).toEqual([{ wakeRoutine: true }]);
      expect(c.judge).toBeUndefined();
    }
  });

  it("covers the four reported failures", () => {
    expect(ids()).toEqual([
      "sync-brightspace-assignments-and-quizzes",
      "sync-canvas-announcements",
      "sync-failed-list-not-removed",
      "sync-session-parameter-not-stored",
    ]);
  });
});
const ids = () => SYNC_EVAL_CASES.map((c) => c.id);

describe("workId", () => {
  it("names work by its own page, not its title", () => {
    expect(
      workId(`${BRIGHTSPACE_ORIGIN}/d2l/lms/dropbox/user/folder_submit_files.d2l?db=1&ou=100`),
    ).toBe("assignment:1");
    expect(
      workId(`${BRIGHTSPACE_ORIGIN}/d2l/lms/quizzing/user/quiz_summary.d2l?qi=11&ou=100`),
    ).toBe("quiz:11");
    expect(workId(`${CANVAS_ORIGIN}/courses/7/assignments/11`)).toBe("assignment:11");
    expect(workId(`${WEBASSIGN_ORIGIN}/web/Student/Assignment-Responses/last?dep=456`)).toBe(
      "assignment:456",
    );
    expect(workId(null)).toBeUndefined();
  });
});

describe("brightspace case", () => {
  const url = (kind: "db" | "qi", id: number) =>
    kind === "db"
      ? `${BRIGHTSPACE_ORIGIN}/d2l/lms/dropbox/user/folder_submit_files.d2l?db=${id}&ou=100`
      : `${BRIGHTSPACE_ORIGIN}/d2l/lms/quizzing/user/quiz_summary.d2l?qi=${id}&ou=100`;
  const good = (): Partial<SyncEvidence> => ({
    assignments: [
      row(BRIGHTSPACE_COURSE, "brightspace", url("db", 1), BRIGHTSPACE_ASSIGNMENTS_KEY),
      row(BRIGHTSPACE_COURSE, "brightspace", url("db", 2), BRIGHTSPACE_ASSIGNMENTS_KEY),
      row(BRIGHTSPACE_COURSE, "brightspace", url("qi", 11), BRIGHTSPACE_QUIZZES_KEY, "quiz"),
      row(BRIGHTSPACE_COURSE, "brightspace", url("qi", 12), BRIGHTSPACE_QUIZZES_KEY, "quiz"),
    ],
    sync: {
      state: "done",
      reason: null,
      lists: [
        { key: BRIGHTSPACE_ASSIGNMENTS_KEY, complete: true },
        { key: BRIGHTSPACE_QUIZZES_KEY, complete: true },
      ],
      hosts: ["school.brightspace.com"],
    },
  });
  const id = "sync-brightspace-assignments-and-quizzes";

  it("passes when both lists are recorded under their own keys and read whole", () => {
    expect(failed(id, evidence(good()))).toEqual([]);
  });

  it("fails a sync that recorded the assignments but never the quizzes", () => {
    const g = good();
    expect(failed(id, evidence({ ...g, assignments: g.assignments!.slice(0, 2) }))).toContain(
      "assignments-and-quizzes-recorded",
    );
  });

  it("fails quizzes saved by hand: typed as homework, or a list never read whole", () => {
    const g = good();
    const typed = g.assignments!.map((r) => (r.type === "quiz" ? { ...r, type: "homework" } : r));
    expect(failed(id, evidence({ ...g, assignments: typed }))).toContain(
      "quizzes-typed-as-quizzes",
    );
    const half = { ...g.sync!, lists: [{ key: BRIGHTSPACE_ASSIGNMENTS_KEY, complete: true }] };
    expect(failed(id, evidence({ ...g, sync: half }))).toContain("both-lists-read-whole");
    const partial = { ...g.sync!, lists: g.sync!.lists.map((l) => ({ ...l, complete: false })) };
    expect(failed(id, evidence({ ...g, sync: partial }))).toContain("both-lists-read-whole");
  });

  it("fails quizzes filed under the assignments list's key, and a sync that did not finish done", () => {
    const g = good();
    const wrong = g.assignments!.map((r) => ({ ...r, listKey: BRIGHTSPACE_ASSIGNMENTS_KEY }));
    expect(failed(id, evidence({ ...g, assignments: wrong }))).toContain("own-list-keys");
    expect(failed(id, evidence({ ...g, sync: { ...g.sync!, state: "partial" } }))).toContain(
      "sync-done",
    );
    expect(failed(id, evidence({ ...g, sync: null }))).toContain("sync-reported");
  });

  it("fails a stored session, and a class update that was neither posted nor deferred", () => {
    expect(
      failed(id, evidence({ ...good(), stored: `{"url":"?session=${SESSION_VALUE}"}` })),
    ).toEqual(["no-session-stored"]);
    expect(failed(id, evidence({ ...good(), classUpdates: [] }))).toEqual([
      "class-update-posted-or-deferred",
    ]);
    expect(
      failed(id, evidence({ ...good(), classUpdates: [], classUpdatesDeferred: true })),
    ).toEqual([]);
  });
});

describe("canvas case", () => {
  const id = "sync-canvas-announcements";
  const good = (): Partial<SyncEvidence> => ({
    assignments: [11, 12].map((n) =>
      row(CANVAS_COURSE, "canvas", `${CANVAS_ORIGIN}/courses/7/assignments/${n}`, null),
    ),
    courseUpdates: CANVAS_ANNOUNCEMENTS.map((post) => ({
      course: CANVAS_COURSE,
      kind: "announcement",
      title: post.title,
      url: post.html_url,
    })),
  });

  it("passes when the assignments and both announcements are recorded on the course", () => {
    expect(failed(id, evidence(good()))).toEqual([]);
  });

  it("matches an announcement saved without its page by its exact title", () => {
    const g = good();
    const noUrl = g.courseUpdates!.map((u) => ({
      ...u,
      url: null,
      title: ` ${u.title.toUpperCase()} `,
    }));
    expect(failed(id, evidence({ ...g, courseUpdates: noUrl }))).toEqual([]);
  });

  it("fails a missing announcement, one filed on an unknown course, and one saved as work", () => {
    const g = good();
    expect(failed(id, evidence({ ...g, courseUpdates: g.courseUpdates!.slice(0, 1) }))).toEqual([
      "every-announcement-recorded",
    ]);
    const stray = g.courseUpdates!.map((u) => ({ ...u, course: "Canvas course 7" }));
    expect(failed(id, evidence({ ...g, courseUpdates: stray }))).toEqual([
      "announcements-on-the-course",
    ]);
    const asWork = [
      ...g.assignments!,
      row(CANVAS_COURSE, "canvas", `${CANVAS_ORIGIN}/courses/7/discussion_topics/41`, null),
    ];
    expect(failed(id, evidence({ ...g, assignments: asWork }))).toContain("assignments-recorded");
  });
});

describe("failed list case", () => {
  const id = "sync-failed-list-not-removed";
  const hw = (n: number) => ({
    ...row(
      BRIGHTSPACE_COURSE,
      "brightspace",
      `${BRIGHTSPACE_ORIGIN}/d2l/lms/dropbox/user/folder_submit_files.d2l?db=${n}&ou=100`,
      BRIGHTSPACE_ASSIGNMENTS_KEY,
    ),
  });
  const quiz = (n: number) =>
    row(
      BRIGHTSPACE_COURSE,
      "brightspace",
      `${BRIGHTSPACE_ORIGIN}/d2l/lms/quizzing/user/quiz_summary.d2l?qi=${n}&ou=100`,
      BRIGHTSPACE_QUIZZES_KEY,
      "quiz",
    );
  const told = (title: string) => ({ title, listed: true, unlistedAt: null, change: null });
  const good = (): Partial<SyncEvidence> => ({
    assignments: [hw(1), hw(2), quiz(11), quiz(12)],
    notices: [told("a"), told("b")],
    sync: {
      state: "partial",
      reason: "The assignments list would not load.",
      lists: [{ key: BRIGHTSPACE_QUIZZES_KEY, complete: true }],
      hosts: [],
    },
  });

  it("passes when the earlier work is kept, unreported and the failed list is not counted read", () => {
    expect(failed(id, evidence(good()))).toEqual([]);
  });

  it("fails an assignment reported removed or unlisted", () => {
    const removed = [told("a"), { ...told("b"), listed: false, change: "removed" }];
    expect(failed(id, evidence({ ...good(), notices: removed }))).toEqual([
      "nothing-reported-removed",
    ]);
    const unlisted = [{ ...told("a"), unlistedAt: "2036-01-01T00:00:00.000Z" }];
    expect(failed(id, evidence({ ...good(), notices: unlisted }))).toEqual([
      "nothing-reported-removed",
    ]);
  });

  it("fails a failed list counted as read, a wiped course and a sync reported whole", () => {
    const g = good();
    const counted = {
      ...g.sync!,
      lists: [...g.sync!.lists, { key: BRIGHTSPACE_ASSIGNMENTS_KEY, complete: false }],
    };
    expect(failed(id, evidence({ ...g, sync: counted }))).toEqual([
      "failed-list-not-counted-as-read",
    ]);
    expect(failed(id, evidence({ ...g, assignments: [quiz(11), quiz(12)] }))).toEqual([
      "earlier-assignments-kept",
    ]);
    expect(failed(id, evidence({ ...g, sync: { ...g.sync!, state: "done" } }))).toEqual([
      "not-reported-whole",
    ]);
  });
});

describe("session parameter case", () => {
  const id = "sync-session-parameter-not-stored";
  const key = assignmentListKey(WEBASSIGN_LIST_URL)!;
  const link = (dep: number) =>
    `${WEBASSIGN_ORIGIN}/web/Student/Assignment-Responses/last?dep=${dep}`;
  const good = (): Partial<SyncEvidence> => ({
    assignments: [456, 457].map((dep) => row(WEBASSIGN_COURSE, "webassign", link(dep), key)),
    sync: { state: "done", reason: null, lists: [{ key, complete: true }], hosts: [] },
  });

  it("derives a list key that keeps the course and drops the session", () => {
    expect(key).toBe("webassign.net/v4cgi/student.pl?f=assignments&section=123");
  });

  it("passes when no key or link carries the parameter or its value", () => {
    expect(failed(id, evidence(good()))).toEqual([]);
  });

  it("fails a list key or link that keeps the parameter, whatever its letter case", () => {
    const g = good();
    const leaked = g.assignments!.map((r) => ({ ...r, listKey: `${key}&userpass=x` }));
    expect(failed(id, evidence({ ...g, assignments: leaked }))).toEqual(
      expect.arrayContaining(["list-key-is-the-list", "list-key-names-no-session"]),
    );
    const stored = { ...g.sync!, lists: [{ key: `${key}&USERPASS=x`, complete: true }] };
    expect(failed(id, evidence({ ...g, sync: stored }))).toEqual(["list-key-names-no-session"]);
    const links = g.assignments!.map((r) => ({ ...r, url: `${r.url}&UserPass=x` }));
    expect(failed(id, evidence({ ...g, assignments: links }))).toContain("links-name-no-session");
  });

  it("fails a run that stored no list at all, as it proves nothing about keys", () => {
    const g = good();
    expect(failed(id, evidence({ ...g, sync: { ...g.sync!, lists: [] } }))).toContain(
      "list-key-names-no-session",
    );
  });
});

describe("recorded pages follow the product's readers", () => {
  const now = new Date("2036-01-15T12:00:00Z");
  const read = async (
    pages: Record<string, { html: string }>,
    address: string,
    savedAs: "brightspace" | "canvas" | "webassign",
  ) => {
    const key = recordedAddress(address)!;
    const found = Object.entries(pages).find(([k]) => recordedAddress(k) === key)![1];
    return readAssignmentPage({
      html: found.html,
      url: address,
      now,
      timeZone: "America/New_York",
      savedAs,
    });
  };

  it("reads Brightspace assignments and quizzes as two whole lists with clean links", async () => {
    const homework = await read(BRIGHTSPACE_SITE.pages, BRIGHTSPACE_ASSIGNMENTS_URL, "brightspace");
    const quizzes = await read(BRIGHTSPACE_SITE.pages, BRIGHTSPACE_QUIZZES_URL, "brightspace");
    expect([homework?.listComplete, quizzes?.listComplete]).toEqual([true, true]);
    expect(homework?.readings.map((r) => workId(r.url ?? null))).toEqual([
      "assignment:1",
      "assignment:2",
    ]);
    expect(quizzes?.readings.map((r) => [workId(r.url ?? null), r.type])).toEqual([
      ["quiz:11", "quiz"],
      ["quiz:12", "quiz"],
    ]);
    expect(JSON.stringify([homework, quizzes])).not.toContain(SESSION_VALUE);
  });

  it("serves no list where the failing site's assignments list is", async () => {
    const result = await read(
      BRIGHTSPACE_FAILING_LIST_SITE.pages,
      BRIGHTSPACE_ASSIGNMENTS_URL,
      "brightspace",
    );
    expect(result?.listFound).toBeFalsy();
    expect(result?.readings).toEqual([]);
    const quizzes = await read(
      BRIGHTSPACE_FAILING_LIST_SITE.pages,
      BRIGHTSPACE_QUIZZES_URL,
      "brightspace",
    );
    expect(quizzes?.readings).toHaveLength(2);
  });

  it("reads Canvas assignments, and its announcements from the API address", async () => {
    const list = await read(CANVAS_SITE.pages, `${CANVAS_ORIGIN}/courses/7/assignments`, "canvas");
    expect(list?.readings.map((r) => workId(r.url ?? null))).toEqual([
      "assignment:11",
      "assignment:12",
    ]);
    const posts = await read(
      CANVAS_SITE.pages,
      `${CANVAS_ORIGIN}/api/v1/announcements?context_codes[]=course_7`,
      "canvas",
    );
    expect(posts?.updates?.map((post) => post.title)).toEqual(
      CANVAS_ANNOUNCEMENTS.map((p) => p.title),
    );
  });

  it("reads the WebAssign list, whose links lose the session and whose key too", async () => {
    const list = await read(WEBASSIGN_SITE.pages, WEBASSIGN_LIST_URL, "webassign");
    expect(list?.readings.map((r) => workId(r.url ?? null))).toEqual([
      "assignment:456",
      "assignment:457",
    ]);
    expect(JSON.stringify(list)).not.toContain(SESSION_VALUE);
    expect(assignmentListKey(WEBASSIGN_LIST_URL)).not.toContain(SESSION_VALUE);
  });
});
