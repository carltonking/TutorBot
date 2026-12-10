import { assignmentSourceKey, SCHOOL_PLATFORMS } from "@rakazo/core";
import { describe, expect, it, vi } from "vitest";
import { recordSyncCostHeard } from "./assignment-sync.js";
import type { AssignmentToolDeps } from "./assignment-tools.js";
import {
  NO_READER,
  NOT_A_SCHOOL_SITE,
  readingsFromItems,
  reportAssignmentSync,
  SITES_LEFT,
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
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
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
      { url: "https://connect.mheducation.com/student/todo", html: "<html></html>" },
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
function syncingDeps(
  saved: { platform: string; url: string; name?: string }[] = [
    { platform: "brightspace", url: "https://lms.example.edu", name: "lms_login" },
  ],
) {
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
  Object.assign(prisma.assignmentSync, { update: vi.fn(write), updateMany: vi.fn(write) });
  prisma.vaultCredential.findMany.mockResolvedValue(
    saved.map((site) => ({
      auth: { type: "login" },
      name: site.name ?? "school_login",
      origin: new URL(site.url).origin,
      schoolPlatform: site.platform,
      schoolUrl: site.url,
    })),
  );
  return { deps, prisma, row: () => row };
}

describe("ending a sync", () => {
  it("records the announcements ask once the run reports, but not the cost until it posts", async () => {
    const { deps, row } = syncingDeps([]);
    const askedAt = new Date();
    await deps.prisma.assignmentSync.upsert({
      where: { spaceId_userId: run.owner },
      create: { ...run.owner },
      update: { pendingCostRuns: 48, pendingCostUsd: 12.5, pendingAnnouncementsAt: askedAt },
    });
    expect(row()).not.toHaveProperty("costNotedUsd");
    await reportAssignmentSync(deps, run, { outcome: "done" });
    // The run reported and said nothing to the student: the cost is still owed.
    expect(row()).toMatchObject({
      announcementsAskedAt: askedAt,
      pendingAnnouncementsAt: null,
      pendingCostRuns: 48,
      pendingCostUsd: 12.5,
    });
    expect(row()).not.toHaveProperty("costNotedUsd");
    await recordSyncCostHeard(deps.prisma, run.owner, run.runId);
    expect(row()).toMatchObject({
      costNotedRuns: 48,
      costNotedUsd: 12.5,
      pendingCostRuns: null,
      pendingCostUsd: null,
    });
  });

  it("leaves the cost owed when another run than the one holding it posted", async () => {
    const { deps, row } = syncingDeps([]);
    await deps.prisma.assignmentSync.upsert({
      where: { spaceId_userId: run.owner },
      create: { ...run.owner },
      update: { pendingCostRuns: 48, pendingCostUsd: 12.5 },
    });
    await recordSyncCostHeard(deps.prisma, run.owner, "another-run");
    expect(row()).toMatchObject({ pendingCostRuns: 48 });
    expect(row()).not.toHaveProperty("costNotedUsd");
  });

  it("leaves the notes owed when the run waits for a sign-in instead of reporting done", async () => {
    const { deps, row } = syncingDeps([]);
    await deps.prisma.assignmentSync.upsert({
      where: { spaceId_userId: run.owner },
      create: { ...run.owner },
      update: { pendingCostRuns: 48, pendingCostUsd: 12.5 },
    });
    await reportAssignmentSync(deps, run, { outcome: "needs_sign_in" });
    expect(row()).toMatchObject({ pendingCostRuns: 48 });
    expect(row()).not.toHaveProperty("costNotedUsd");
  });

  it("sends a done back while a saved site is unread, naming its address and saved login", async () => {
    const { deps, row } = syncingDeps();
    await saveAssignmentsFromPage(deps, run, { url: "https://www.gradescope.com/courses/1" }, [
      item,
    ]);
    const result = await reportAssignmentSync(deps, run, { outcome: "done" });
    expect(result).toEqual({
      error: SITES_LEFT,
      left: [
        "lms.example.edu: not read. Open https://lms.example.edu. When it asks to sign in, fill the saved login lms_login with browser_act fill_secret.",
      ],
    });
    expect(row()).toMatchObject({ state: "running" });
  });

  it("sends a report with a reason back once, then takes it as partial", async () => {
    const { deps, row } = syncingDeps();
    await saveAssignmentsFromPage(deps, run, { url: "https://www.gradescope.com/courses/1" }, [
      item,
    ]);
    const reason = "Brightspace was down.";
    expect(await reportAssignmentSync(deps, run, { outcome: "done", reason })).toMatchObject({
      error: SITES_LEFT,
    });
    const result = await reportAssignmentSync(deps, run, { outcome: "done", reason });
    expect(result).toEqual({ ok: true, state: "partial", not_synced: ["lms.example.edu"] });
    expect(row()).toMatchObject({
      state: "partial",
      reason,
      sites: [
        { host: "lms.example.edu", platform: "brightspace", lastSyncedAt: null },
        { host: "gradescope.com", platform: "gradescope", lastSyncedAt: expect.any(String) },
      ],
    });
  });

  it("counts each saved site as read when its lists are on another host of its platform", async () => {
    // Saved as students save them: Gradescope as another site, and login pages of a platform.
    const { deps } = syncingDeps([
      { platform: "other", url: "https://www.gradescope.com" },
      { platform: "other", url: "https://account.cengage.com/login" },
      { platform: "pearson", url: "https://mylabmastering.pearson.com" },
    ]);
    for (const url of [
      "https://www.gradescope.com/courses/1",
      "https://ng.cengage.com/static/nb/ui/evo/index.html?deploymentId=1",
      "https://session.masteringchemistry.com/myct/assignments",
    ])
      await saveAssignmentsFromPage(deps, run, { url }, [{ ...item, url }]);
    expect(await reportAssignmentSync(deps, run, { outcome: "done" })).toEqual({
      ok: true,
      state: "done",
    });
  });

  it.each(
    Object.entries({
      canvas: "https://yourschool.instructure.com/courses/1/assignments",
      google_classroom: "https://classroom.google.com/u/0/c/MTA/a",
      brightspace: "https://yourschool.brightspace.com/d2l/lms/dropbox/user/folders_list.d2l?ou=1",
      blackboard: "https://yourschool.blackboard.com/ultra/courses/_1_1/outline",
      moodle: "https://moodle.yourschool.edu/mod/assign/index.php?id=1",
      schoology: "https://yourschool.schoology.com/course/1/materials",
      gradescope: "https://www.gradescope.com/courses/1",
      webassign: "https://www.webassign.net/web/Student/Assignment-Responses/last?dep=1",
      cengage: "https://ng.cengage.com/static/nb/ui/evo/index.html?deploymentId=1",
      pearson: "https://mylab.pearson.com/courses/1/assignments",
    }),
  )(
    "counts a %s site saved at its catalog address as read from a typical list",
    async (id, list) => {
      const platform = SCHOOL_PLATFORMS.find((entry) => entry.id === id)!;
      const { deps } = syncingDeps([{ platform: id, url: platform.url ?? platform.example }]);
      await saveAssignmentsFromPage(deps, run, { url: list }, [{ ...item, url: list }]);
      expect(await reportAssignmentSync(deps, run, { outcome: "done" })).toEqual({
        ok: true,
        state: "done",
      });
    },
  );

  it("counts a saved Cengage login as read when its course opened on WebAssign", async () => {
    const { deps } = syncingDeps([
      { platform: "cengage", url: "https://account.cengage.com/login" },
    ]);
    const list = "https://www.webassign.net/web/Student/Assignment-Responses/last?dep=1";
    await saveAssignmentsFromPage(deps, run, { url: list }, [{ ...item, url: list }]);
    expect(await reportAssignmentSync(deps, run, { outcome: "done" })).toEqual({
      ok: true,
      state: "done",
    });
  });

  it("counts a course read when its list was found empty, though its old work is not on it", async () => {
    const { deps, prisma } = syncingDeps();
    const list = "https://lms.example.edu/d2l/lms/dropbox/user/folders_list.d2l?ou=5";
    prisma.assignment.findMany.mockImplementation(async (args: { where: object }) =>
      "lastSeenAt" in args.where
        ? [
            {
              courseId: "c5",
              platform: "brightspace",
              url: "https://lms.example.edu/d2l/lms/dropbox/user/folder_submit_files.d2l?db=9&ou=5",
              listKey: null,
              lastSeenAt: new Date(Date.now() - 7 * 24 * 60 * 60_000),
              course: { name: "Urban Environment" },
            },
          ]
        : [],
    );
    const empty = `<a class="d2l-navigation-s-link" href="/d2l/home/5">Urban Environment</a>
      <table summary="List of assignments for this course"></table>`;
    await syncAssignmentsFromHtml(deps, run, { url: list, html: empty }, "UTC");
    expect(await reportAssignmentSync(deps, run, { outcome: "done" })).toEqual({
      ok: true,
      state: "done",
    });
  });

  it("sends a done back while a course's quizzes list was not read, then accepts it once it is", async () => {
    const { deps, prisma } = syncingDeps();
    const origin = "https://lms.example.edu";
    const lastWeek = new Date(Date.now() - 7 * 24 * 60 * 60_000);
    prisma.assignment.findMany.mockImplementation(async (args: { where: object }) =>
      "lastSeenAt" in args.where
        ? [
            {
              courseId: "c5",
              platform: "brightspace",
              url: `${origin}/d2l/lms/dropbox/user/folder_submit_files.d2l?db=9&ou=5`,
              listKey: null,
              lastSeenAt: lastWeek,
              course: { name: "Urban Environment" },
            },
            {
              courseId: "c5",
              platform: "brightspace",
              url: `${origin}/d2l/lms/quizzing/user/quizzes_list.d2l?ou=5`,
              listKey: null,
              lastSeenAt: lastWeek,
              course: { name: "Urban Environment" },
            },
          ]
        : [],
    );
    const nav = '<a class="d2l-navigation-s-link" href="/d2l/home/5">Urban Environment</a>';
    const assignments = `${nav}<table summary="List of assignments for this course"></table>`;
    const quizzes = `${nav}<table summary="List of quizzes for this course"></table>`;
    await syncAssignmentsFromHtml(
      deps,
      run,
      { url: `${origin}/d2l/lms/dropbox/user/folders_list.d2l?ou=5`, html: assignments },
      "UTC",
    );
    // The assignments list alone leaves the course's quizzes unread, and the hint names the list.
    expect(await reportAssignmentSync(deps, run, { outcome: "done" })).toEqual({
      error: SITES_LEFT,
      left: [
        `lms.example.edu: Courses not read this run: Urban Environment (quizzes: ${origin}/d2l/lms/quizzing/user/quizzes_list.d2l?ou=5).`,
      ],
    });
    await syncAssignmentsFromHtml(
      deps,
      run,
      { url: `${origin}/d2l/lms/quizzing/user/quizzes_list.d2l?ou=5`, html: quizzes },
      "UTC",
    );
    expect(await reportAssignmentSync(deps, run, { outcome: "done" })).toEqual({
      ok: true,
      state: "done",
    });
  });

  it("does not count a sign-in page as reading its site, and names the saved login to fill", async () => {
    const { deps, row } = syncingDeps([
      { platform: "other", url: "https://www.gradescope.com", name: "gradescope_login" },
    ]);
    const result = await syncAssignmentsFromHtml(
      deps,
      run,
      {
        url: "https://www.gradescope.com/login",
        html: '<form><input type="email"><input type="password"></form>',
      },
      "UTC",
    );
    expect(result).toMatchObject({
      platform: "gradescope",
      added: 0,
      warnings: expect.arrayContaining([
        expect.stringContaining("Fill the saved login gradescope_login"),
      ]),
    });
    expect(row().sites).toBeNull();
  });

  it("sends a done back while a course seen on a read site was not read, with its list", async () => {
    const { deps, prisma } = syncingDeps([
      { platform: "other", url: "https://www.gradescope.com" },
    ]);
    const lastWeek = new Date(Date.now() - 7 * 24 * 60 * 60_000);
    const recent = (courseId: string, name: string, url: string, lastSeenAt: Date) => ({
      courseId,
      platform: "gradescope",
      url,
      lastSeenAt,
      course: { name },
    });
    prisma.assignment.findMany.mockImplementation(async (args: { where: object }) =>
      "lastSeenAt" in args.where
        ? [
            recent("c1", "Calculus II", item.url, new Date()),
            recent(
              "c2",
              "Discrete Mathematics",
              "https://www.gradescope.com/courses/7/assignments/9",
              lastWeek,
            ),
          ]
        : [],
    );
    await saveAssignmentsFromPage(deps, run, { url: "https://www.gradescope.com/courses/1" }, [
      item,
    ]);
    expect(await reportAssignmentSync(deps, run, { outcome: "done" })).toEqual({
      error: SITES_LEFT,
      left: [
        "gradescope.com: Courses not read this run: Discrete Mathematics (https://www.gradescope.com/courses/7).",
      ],
    });
    const ended = await reportAssignmentSync(deps, run, {
      outcome: "done",
      reason: "Time ran out.",
    });
    expect(ended).toEqual({ ok: true, state: "partial", not_synced: ["gradescope.com"] });
  });

  it("reports a sync that read no site as failed, whatever the bot says", async () => {
    const { deps, row } = syncingDeps();
    await reportAssignmentSync(deps, run, { outcome: "done", reason: "All good." });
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
