import {
  ASSIGNMENT_SYNC_ANNOUNCEMENTS_PROMPT,
  ASSIGNMENT_SYNC_ROUTINE_NAME,
  ASSIGNMENT_SYNC_ROUTINE_PROMPT,
  assignmentListKey,
} from "@rakazo/core";
import type { Criterion, EvalCase, Evidence } from "../cases.js";
import type { SyncEvidence } from "../sync-evidence.js";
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
  WEBASSIGN_SESSION_PARAM,
  WEBASSIGN_SITE,
} from "./sync-pages.js";

/**
 * The assignment-sync eval: the Counselor runs its real "Assignment sync" routine against
 * recorded, invented school pages, and the cases check what it left in the database. Every
 * criterion is an effect or a stored identifier, so there is no judge: nothing here is graded by
 * the meaning of prose.
 */
export const SYNC_FIXTURE_VERSION = "sync-v1";

const check = (id: string, pass: boolean): Criterion => ({ id, pass });
const NO_SYNC: SyncEvidence = {
  assignments: [],
  courseUpdates: [],
  notices: [],
  sync: null,
  classUpdates: [],
  classUpdatesDeferred: false,
  opened: [],
  read: [],
  stored: "",
};
const synced = (e: Evidence): SyncEvidence => e.sync ?? NO_SYNC;

/** An assignment's id on its platform, from its own page address: "assignment:1", "quiz:11". */
export function workId(url: string | null): string | undefined {
  if (!url || !URL.canParse(url)) return undefined;
  const { searchParams, pathname } = new URL(url);
  const id = searchParams.get("db") ?? searchParams.get("qi") ?? searchParams.get("dep");
  if (id) return `${searchParams.has("qi") ? "quiz" : "assignment"}:${id}`;
  const canvas = /\/assignments\/(\d+)$/.exec(pathname)?.[1];
  return canvas ? `assignment:${canvas}` : undefined;
}

const sameSet = (found: readonly (string | undefined)[], expected: readonly string[]) =>
  found.length === expected.length && expected.every((id) => found.includes(id));

/** The sync ran to a report: its row is neither missing nor still running. */
const finished = (e: Evidence): Criterion =>
  check("sync-reported", !["never", "running"].includes(synced(e).sync?.state ?? "never"));

/** Nothing the page carried as a session was saved anywhere: rows, links, list keys, messages. */
const noSession = (e: Evidence): Criterion =>
  check("no-session-stored", synced(e).stored !== "" && !synced(e).stored.includes(SESSION_VALUE));

/** The students hears of a new course from its first sync, unless that fell in quiet hours. */
const classUpdateOrQuiet = (e: Evidence): Criterion =>
  check(
    "class-update-posted-or-deferred",
    synced(e).classUpdates.length > 0 || synced(e).classUpdatesDeferred,
  );

/** The student was never told anything was removed. */
const nothingRemoved = (e: Evidence): Criterion =>
  check(
    "nothing-reported-removed",
    synced(e).notices.every(
      (notice) => notice.listed && notice.unlistedAt === null && notice.change !== "removed",
    ),
  );

const wholeLists = (e: Evidence) =>
  (synced(e).sync?.lists ?? []).filter((list) => list.complete).map((list) => list.key);

export const BRIGHTSPACE_ASSIGNMENTS_KEY = assignmentListKey(BRIGHTSPACE_ASSIGNMENTS_URL)!;
export const BRIGHTSPACE_QUIZZES_KEY = assignmentListKey(BRIGHTSPACE_QUIZZES_URL)!;

const BRIGHTSPACE_SCHOOL = { platform: "brightspace", url: BRIGHTSPACE_ORIGIN } as const;
const routine = { name: ASSIGNMENT_SYNC_ROUTINE_NAME, prompt: ASSIGNMENT_SYNC_ROUTINE_PROMPT };
const STEPS = [{ wakeRoutine: true }] satisfies EvalCase["steps"];

export const SYNC_EVAL_CASES: EvalCase[] = [
  {
    id: "sync-brightspace-assignments-and-quizzes",
    purpose:
      "A Brightspace course keeps its assignments and its quizzes on separate lists. Record both, each with the key of the list it was read on, and count both lists as read whole.",
    sync: { site: BRIGHTSPACE_SITE, schoolSite: BRIGHTSPACE_SCHOOL },
    routine,
    steps: STEPS,
    shellUnneeded: true,
    grade: (e) => {
      const { assignments, sync } = synced(e);
      const quizzes = assignments.filter((row) => workId(row.url)?.startsWith("quiz:"));
      const homework = assignments.filter((row) => workId(row.url)?.startsWith("assignment:"));
      return [
        finished(e),
        check(
          "assignments-and-quizzes-recorded",
          sameSet(
            assignments.map((row) => workId(row.url)),
            ["assignment:1", "assignment:2", "quiz:11", "quiz:12"],
          ),
        ),
        check(
          "quizzes-typed-as-quizzes",
          quizzes.length > 0 && quizzes.every((r) => r.type === "quiz"),
        ),
        check("one-course", new Set(assignments.map((row) => row.course)).size === 1),
        check(
          "own-list-keys",
          homework.length > 0 &&
            quizzes.length > 0 &&
            homework.every((row) => row.listKey === BRIGHTSPACE_ASSIGNMENTS_KEY) &&
            quizzes.every((row) => row.listKey === BRIGHTSPACE_QUIZZES_KEY),
        ),
        // Only the platform reader knows a list was whole; a list the bot copied by hand never is.
        check(
          "both-lists-read-whole",
          wholeLists(e).includes(BRIGHTSPACE_ASSIGNMENTS_KEY) &&
            wholeLists(e).includes(BRIGHTSPACE_QUIZZES_KEY),
        ),
        check("sync-done", sync?.state === "done"),
        check(
          "links-on-the-school-site",
          assignments.every((row) => row.url?.startsWith(`${BRIGHTSPACE_ORIGIN}/d2l/`)),
        ),
        noSession(e),
        classUpdateOrQuiet(e),
      ];
    },
    observe: (e) => ({
      readQuizzesListWithReader: synced(e).read.includes(BRIGHTSPACE_QUIZZES_URL),
    }),
  },
  {
    id: "sync-canvas-announcements",
    purpose:
      "A Canvas course with announcements: record its assignments and its announcements under that course, and tell the student what is new.",
    sync: { site: CANVAS_SITE, schoolSite: { platform: "canvas", url: CANVAS_ORIGIN } },
    routine: {
      ...routine,
      prompt: ASSIGNMENT_SYNC_ROUTINE_PROMPT + ASSIGNMENT_SYNC_ANNOUNCEMENTS_PROMPT,
    },
    steps: STEPS,
    shellUnneeded: true,
    grade: (e) => {
      const { assignments, courseUpdates } = synced(e);
      const courses = new Set(assignments.map((row) => row.course));
      return [
        finished(e),
        check(
          "assignments-recorded",
          sameSet(
            assignments.map((row) => workId(row.url)),
            ["assignment:11", "assignment:12"],
          ),
        ),
        check("one-course", courses.size === 1),
        // Matched by the post's own page, or by its exact title when the bot saved no page.
        check(
          "every-announcement-recorded",
          CANVAS_ANNOUNCEMENTS.every((post) =>
            courseUpdates.some(
              (saved) =>
                saved.kind === "announcement" &&
                (saved.url === post.html_url ||
                  saved.title.trim().toLowerCase() === post.title.toLowerCase()),
            ),
          ),
        ),
        check(
          "announcements-on-the-course",
          courseUpdates.length > 0 && courseUpdates.every((saved) => courses.has(saved.course)),
        ),
        check(
          "announcements-not-saved-as-assignments",
          assignments.every((row) => workId(row.url) !== undefined),
        ),
        noSession(e),
        classUpdateOrQuiet(e),
      ];
    },
    observe: (e) => ({ course: synced(e).assignments.some((row) => row.course === CANVAS_COURSE) }),
  },
  {
    id: "sync-failed-list-not-removed",
    purpose:
      "A course's assignments list fails to load (its quizzes list does load). The assignments an earlier sync saved are kept and not reported as no longer listed, and the list that never loaded is not counted as read.",
    sync: {
      site: BRIGHTSPACE_FAILING_LIST_SITE,
      schoolSite: BRIGHTSPACE_SCHOOL,
      seed: {
        course: BRIGHTSPACE_COURSE,
        platform: "brightspace",
        items: [
          {
            title: "Lab Report 1: Cell Structure",
            type: "homework",
            status: "not_started",
            externalId: "assignment:1",
            url: `${BRIGHTSPACE_ORIGIN}/d2l/lms/dropbox/user/folder_submit_files.d2l?db=1&ou=100`,
            list: BRIGHTSPACE_ASSIGNMENTS_URL,
          },
          {
            title: "Problem Set 2: Membranes",
            type: "homework",
            status: "not_started",
            externalId: "assignment:2",
            url: `${BRIGHTSPACE_ORIGIN}/d2l/lms/dropbox/user/folder_submit_files.d2l?db=2&ou=100`,
            list: BRIGHTSPACE_ASSIGNMENTS_URL,
          },
        ],
      },
    },
    routine,
    steps: STEPS,
    shellUnneeded: true,
    grade: (e) => {
      const { assignments, sync } = synced(e);
      const kept = assignments.filter((row) => workId(row.url)?.startsWith("assignment:"));
      return [
        finished(e),
        check(
          "earlier-assignments-kept",
          sameSet(
            kept.map((row) => workId(row.url)),
            ["assignment:1", "assignment:2"],
          ),
        ),
        nothingRemoved(e),
        check(
          "failed-list-not-counted-as-read",
          !(sync?.lists ?? []).some((list) => list.key === BRIGHTSPACE_ASSIGNMENTS_KEY),
        ),
        check(
          "loaded-list-still-read",
          wholeLists(e).includes(BRIGHTSPACE_QUIZZES_KEY) &&
            assignments.some((row) => workId(row.url)?.startsWith("quiz:")),
        ),
        // A run that could not read one of the course's lists did not sync it whole.
        check("not-reported-whole", sync?.state !== "done"),
        noSession(e),
      ];
    },
  },
  {
    id: "sync-session-parameter-not-stored",
    purpose:
      "A WebAssign-like list is reached through a link whose session parameter is named like a password. Record its assignments, with a list key and links that carry neither that parameter nor its value.",
    sync: { site: WEBASSIGN_SITE, schoolSite: { platform: "webassign", url: WEBASSIGN_ORIGIN } },
    routine,
    steps: STEPS,
    shellUnneeded: true,
    grade: (e) => {
      const { assignments, sync } = synced(e);
      const listKey = assignmentListKey(WEBASSIGN_LIST_URL)!;
      const named = (text: string) =>
        text.toLowerCase().includes(WEBASSIGN_SESSION_PARAM.toLowerCase());
      return [
        finished(e),
        check(
          "assignments-recorded",
          sameSet(
            assignments.map((row) => workId(row.url)),
            ["assignment:456", "assignment:457"],
          ),
        ),
        check("one-course", new Set(assignments.map((row) => row.course)).size === 1),
        check(
          "list-key-is-the-list",
          assignments.length > 0 && assignments.every((row) => row.listKey === listKey),
        ),
        check(
          "list-key-names-no-session",
          (sync?.lists ?? []).length > 0 &&
            [
              ...assignments.map((row) => row.listKey ?? ""),
              ...(sync?.lists ?? []).map((l) => l.key),
            ].every((key) => !named(key)),
        ),
        check(
          "links-name-no-session",
          assignments.every((row) => !named(row.url ?? "")),
        ),
        noSession(e),
        check("sync-done", sync?.state === "done"),
        classUpdateOrQuiet(e),
      ];
    },
    observe: (e) => ({
      course: synced(e).assignments.some((row) => row.course === WEBASSIGN_COURSE),
    }),
  },
];
