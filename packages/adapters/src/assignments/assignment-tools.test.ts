import { assignmentSourceKey } from "@rakazo/core";
import { describe, expect, it, vi } from "vitest";
import type { AssignmentToolDeps } from "./assignment-tools.js";
import {
  NO_READER,
  NOT_A_SCHOOL_SITE,
  readingsFromItems,
  reportAssignmentSync,
  saveAssignmentsFromPage,
  syncAssignmentsFromHtml,
} from "./assignment-tools.js";

const run = { owner: { spaceId: "space-1", userId: "student-1" }, runId: "run-1" };

/** The tables the sync writes, recording every call; the student has no saved school sites. */
function fakeDeps() {
  const prisma = {
    assignmentCourse: {
      findUnique: vi.fn().mockResolvedValue(null),
      findMany: vi.fn().mockResolvedValue([]),
      upsert: vi.fn().mockResolvedValue({ id: "course-1" }),
    },
    assignment: {
      findMany: vi.fn().mockResolvedValue([]),
      upsert: vi.fn().mockResolvedValue({}),
    },
    assignmentSync: {
      findUnique: vi.fn().mockResolvedValue(null),
      upsert: vi.fn().mockResolvedValue({}),
    },
    vaultCredential: { findMany: vi.fn().mockResolvedValue([]) },
    spaceSettingOverride: { findUnique: vi.fn().mockResolvedValue(null) },
    $executeRaw: vi.fn().mockResolvedValue(1),
    $transaction: vi.fn((work: (tx: unknown) => unknown) => work(prisma)),
  };
  const changed = vi.fn().mockResolvedValue(undefined);
  return { prisma, changed, deps: { prisma, changed } as unknown as AssignmentToolDeps };
}

const item = {
  course: "Calculus II",
  title: "Problem Set 14",
  status: "submitted",
  due_at: "2026-12-12T23:59:00-05:00",
  url: "https://www.gradescope.com/courses/1/assignments/200",
};

describe("items a bot read", () => {
  const page = { platform: "gradescope" as const, host: "gradescope.com" };

  it("keeps an item whose link is its own page on the platform", () => {
    const { readings, rejected } = readingsFromItems([item], page);
    expect(rejected).toEqual([]);
    expect(readings[0]).toMatchObject({
      platform: "gradescope",
      status: "submitted",
      dueAt: "2026-12-13T04:59:00.000Z",
      url: "https://www.gradescope.com/courses/1/assignments/200",
    });
  });

  it("turns away an item linking to another site, and keeps the rest", () => {
    const { readings, rejected } = readingsFromItems(
      [item, { ...item, title: "Elsewhere", url: "https://evil.example/assignments/1" }],
      page,
    );
    expect(readings).toHaveLength(1);
    expect(rejected).toEqual(['"Elsewhere": its url must be its own page on gradescope.com.']);
  });

  it("keeps apart assignments that share one page, such as an announcement, by their titles", () => {
    const announcement = { ...item, url: "https://www.gradescope.com/courses/1/announcements" };
    const { readings } = readingsFromItems(
      [
        { ...announcement, title: "Reading response 1" },
        { ...announcement, title: "Reading response 2" },
        item,
      ],
      page,
    );
    const keys = readings.map(assignmentSourceKey);
    expect(new Set(keys).size).toBe(3);
    // An assignment with a page of its own keeps the key it was saved under before.
    expect(keys[2]).toBe(`url:${item.url}`);
  });

  it("turns away an item without a link", () => {
    const { url: _url, ...noLink } = item;
    expect(readingsFromItems([noLink], page).rejected).toHaveLength(1);
  });

  it("keeps apart quizzes saved one at a time whose links differ only in an id parameter", () => {
    const quiz = (id: string) =>
      readingsFromItems(
        [{ ...item, title: `Quiz ${id}`, url: `${item.url}?assessmentId=${id}` }],
        page,
      ).readings.map(assignmentSourceKey)[0];
    expect(quiz("101")).not.toBe(quiz("102"));
  });

  it("does not key an item by a link that lost a session parameter, which may be another's too", () => {
    const { readings } = readingsFromItems([{ ...item, url: `${item.url}?sesskey=abc` }], page);
    expect(readings[0]).toMatchObject({ url: item.url, linkShared: true });
  });
});

describe("saving from the open page", () => {
  it("refuses a page that is not a saved school site or a homework platform, saving nothing", async () => {
    const { deps, prisma } = fakeDeps();
    const result = await saveAssignmentsFromPage(deps, run, { url: "https://evil.example/list" }, [
      item,
    ]);
    expect(result).toEqual({ error: NOT_A_SCHOOL_SITE });
    expect(prisma.assignment.upsert).not.toHaveBeenCalled();
  });

  it("saves a homework platform's items and marks the sync running and synced", async () => {
    const { deps, prisma, changed } = fakeDeps();
    const result = await saveAssignmentsFromPage(
      deps,
      run,
      { url: "https://www.gradescope.com/courses/1" },
      [item],
    );
    expect(result).toEqual({ added: 1, updated: 0 });
    expect(prisma.assignmentSync.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        update: expect.objectContaining({ state: "running", runId: "run-1" }),
      }),
    );
    expect(changed).toHaveBeenCalled();
  });

  it("saves from a school site added for a Google or SSO sign-in, whose login keeps no password", async () => {
    const { deps, prisma } = fakeDeps();
    // The Vault row an "Other" school site saves; the tools read only its site, never its value.
    prisma.vaultCredential.findMany.mockResolvedValue([
      { auth: { type: "login" }, schoolPlatform: "other", schoolUrl: "https://www.icerynk.com" },
    ]);
    const card = {
      course: "TECH-UB 41",
      title: "Week 13 reflection",
      status: "not_started",
      due_at: "2026-12-10T23:59:00-05:00",
      points: 10,
      url: "https://www.icerynk.com/assignments/913",
    };
    const result = await saveAssignmentsFromPage(
      deps,
      run,
      { url: "https://www.icerynk.com/assignments?course=fa26-tech-ub-41-7w2-001" },
      [card, { ...card, title: "Elsewhere", url: "https://evil.example/assignments/1" }],
    );
    expect(result).toEqual({
      added: 1,
      updated: 0,
      rejected: ['"Elsewhere": its url must be its own page on www.icerynk.com.'],
    });
  });

  it("with no page address (a screen-only computer, or no page read yet), saves each item by its own link and turns away the rest", async () => {
    const { deps, prisma } = fakeDeps();
    prisma.vaultCredential.findMany.mockResolvedValue([
      {
        auth: { type: "login" },
        schoolPlatform: "brightspace",
        schoolUrl: "https://school.example.edu",
      },
    ]);
    const homework = {
      ...item,
      url: "https://school.example.edu/d2l/lms/dropbox/user/folder_submit_files.d2l?db=1&ou=2",
    };
    const elsewhere = { ...item, title: "Elsewhere", url: "https://evil.example/assignments/1" };
    const result = await saveAssignmentsFromPage(deps, run, undefined, [homework, elsewhere]);
    expect(result).toMatchObject({
      added: 1,
      updated: 0,
      rejected: [expect.stringMatching(/^Item 2:/)],
    });
    expect(prisma.assignment.upsert).toHaveBeenCalledTimes(1);
  });
});

describe("reading a page's markup with a built-in parser", () => {
  const html = `<html><body><h1 class="courseHeader--title">Calculus</h1><table id="assignments-student-table"><tbody>
    <tr><th scope="row"><a href="/courses/100/assignments/200/submissions/300">PS 1</a></th><td class="submissionStatus">8.0 / 10.0</td><td></td></tr>
  </tbody></table></body></html>`;

  it("saves what the parser reads, graded work as done", async () => {
    const { deps, prisma } = fakeDeps();
    const result = await syncAssignmentsFromHtml(
      deps,
      run,
      { url: "https://www.gradescope.com/courses/100", html },
      "America/New_York",
    );
    expect(result).toMatchObject({ platform: "gradescope", added: 1 });
    expect(prisma.assignment.upsert.mock.calls[0]![0].create).toMatchObject({
      status: "graded",
      score: 8,
      points: 10,
      sourceKey: "id:200",
    });
  });

  it("sends the bot to read the page itself when no parser knows it", async () => {
    const { deps } = fakeDeps();
    const result = await syncAssignmentsFromHtml(
      deps,
      run,
      { url: "https://www.webassign.net/web/Student/Home.html", html: "<html></html>" },
      "UTC",
    );
    expect(result).toEqual(expect.objectContaining({ platform: "webassign", added: 0 }));
    const unknown = await syncAssignmentsFromHtml(
      deps,
      run,
      { url: "https://school.instructure.com/courses/1", html: "<html></html>" },
      "UTC",
    );
    expect(unknown).toEqual({ error: NO_READER });
  });

  it("warns when the page browser cut the page short", async () => {
    const { deps } = fakeDeps();
    const note = "The page was too long and was cut.";
    const result = await syncAssignmentsFromHtml(
      deps,
      run,
      { url: "https://www.gradescope.com/courses/100", html, note },
      "UTC",
    );
    expect(result).toMatchObject({ added: 1, warnings: [note] });
  });
});

/** fakeDeps with the student's sync row kept in memory, Brightspace saved as a school site. */
function syncingDeps() {
  const { prisma, deps } = fakeDeps();
  let row: Record<string, unknown> = {
    id: "sync-1",
    ...run.owner,
    state: "running",
    runId: run.runId,
    startedAt: new Date(Date.now() - 60_000),
    sites: null,
  };
  const write = async ({ data, update }: { data?: object; update?: object }) => {
    row = { ...row, ...data, ...update };
    return row;
  };
  prisma.assignmentSync.findUnique.mockImplementation(async () => row);
  prisma.assignmentSync.upsert.mockImplementation(write);
  Object.assign(prisma.assignmentSync, { update: vi.fn(write) });
  prisma.vaultCredential.findMany.mockResolvedValue([
    {
      auth: { type: "login" },
      schoolPlatform: "brightspace",
      schoolUrl: "https://lms.example.edu",
    },
  ]);
  return { deps, row: () => row };
}

describe("ending a sync", () => {
  it("reports a sync that read Gradescope but not the saved Brightspace as partial", async () => {
    const { deps, row } = syncingDeps();
    await saveAssignmentsFromPage(deps, run, { url: "https://www.gradescope.com/courses/1" }, [
      item,
    ]);
    const result = await reportAssignmentSync(deps, run, { outcome: "done" });
    expect(result).toEqual({ ok: true, state: "partial", not_synced: ["lms.example.edu"] });
    expect(row()).toMatchObject({
      state: "partial",
      sites: [
        { host: "lms.example.edu", platform: "brightspace", lastSyncedAt: null },
        { host: "gradescope.com", platform: "gradescope", lastSyncedAt: expect.any(String) },
      ],
    });
  });

  it("reports a sync that read no site as failed, whatever the bot says", async () => {
    const { deps, row } = syncingDeps();
    const result = await reportAssignmentSync(deps, run, { outcome: "done", reason: "All good." });
    expect(result).toEqual({ ok: true, state: "failed" });
    expect(row()).toMatchObject({ state: "failed", reason: null });
  });

  it("queues the class updates backup on a save and reports them when the sync ends", async () => {
    const { deps } = fakeDeps();
    const classUpdates = { saved: vi.fn(async () => {}), syncEnded: vi.fn(async () => {}) };
    const withUpdates = { ...deps, classUpdates };
    await saveAssignmentsFromPage(
      withUpdates,
      run,
      { url: "https://www.gradescope.com/courses/1" },
      [item],
    );
    expect(classUpdates.saved).toHaveBeenCalledWith(run.owner);
    expect(classUpdates.syncEnded).not.toHaveBeenCalled();
    await reportAssignmentSync(withUpdates, run, { outcome: "done" });
    expect(classUpdates.syncEnded).toHaveBeenCalledWith(run.owner);
  });

  it("records how it ended for the dashboard", async () => {
    const { deps, prisma } = fakeDeps();
    await reportAssignmentSync(deps, run, {
      outcome: "needs_sign_in",
      reason: "Brightspace asks for Duo.",
    });
    expect(prisma.assignmentSync.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        update: expect.objectContaining({
          state: "needs_sign_in",
          reason: "Brightspace asks for Duo.",
        }),
      }),
    );
  });
});
