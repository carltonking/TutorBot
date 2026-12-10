import type { RecordedPage, RecordedSiteOptions } from "../../apps/recorded-site.js";

/**
 * Recorded pages for the assignment-sync eval. Every school, course, title and address is
 * invented: the markup follows the structure the platform readers expect (the same shapes their
 * own unit tests use), and each assignment link carries a made-up session parameter that must
 * never reach a saved address. Rows carry no due dates: the readers' own tests cover dates, and a
 * far-future deadline would queue reminder jobs the offline queue cannot time.
 */

/** A fake session value planted in links; no saved row may hold it (see `syncStoredLeak`). */
export const SESSION_VALUE = "fx-session-4Hq7";

export const BRIGHTSPACE_ORIGIN = "https://school.brightspace.com";
export const CANVAS_ORIGIN = "https://school.instructure.com";
export const WEBASSIGN_ORIGIN = "https://www.webassign.net";

const page = (title: string, body: string): RecordedPage => ({
  title,
  html: `<html><head><title>${title}</title></head><body id="application" class="ic-app">${body}</body></html>`,
});

/** A page the site could not serve: the answer an overloaded server gives, with no list on it. */
const unavailable = (): RecordedPage =>
  page(
    "Service unavailable",
    "<h1>503 Service temporarily unavailable</h1><p>The page could not be loaded. Try again later.</p>",
  );

// ---------------------------------------------------------------------------------------------
// Brightspace: one course whose assignments and quizzes are separate lists.
// ---------------------------------------------------------------------------------------------

export const BRIGHTSPACE_COURSE = "BIO 101 Introductory Biology";
export const BRIGHTSPACE_ASSIGNMENTS_URL = `${BRIGHTSPACE_ORIGIN}/d2l/lms/dropbox/user/folders_list.d2l?ou=100`;
export const BRIGHTSPACE_QUIZZES_URL = `${BRIGHTSPACE_ORIGIN}/d2l/lms/quizzing/user/quizzes_list.d2l?ou=100`;

const courseNav = `<a class="d2l-navigation-s-link" href="/d2l/home/100">${BRIGHTSPACE_COURSE}</a>`;

function assignmentRow(id: number, title: string, completion: string, score: string, due: string) {
  return `<tr><th scope="row"><div class="d2l-foldername"><a href="/d2l/lms/dropbox/user/folder_submit_files.d2l?db=${id}&amp;ou=100&amp;session=${SESSION_VALUE}">${title}</a></div><div class="d2l-dates-text"><strong>${due}</strong></div></th><td>${completion}</td><td><div class="d2l-grades-score">${score}</div></td></tr>`;
}

function quizRow(id: number, title: string, score: string, due: string) {
  return `<tr><th scope="row"><a class="d2l-link" href="/d2l/lms/quizzing/user/quiz_summary.d2l?qi=${id}&amp;ou=100&amp;session=${SESSION_VALUE}">${title}</a><div class="d2l-dates-text"><strong>${due}</strong></div></th><td><div class="d2l-grades-score">${score}</div></td></tr>`;
}

export const BRIGHTSPACE_ASSIGNMENTS_LIST = page(
  "Assignments",
  `${courseNav}<table summary="List of assignments for this course"><tbody><tr><th scope="col">Assignment</th></tr>${assignmentRow(1, "Lab Report 1: Cell Structure", "Not Submitted", "- / -", "")}${assignmentRow(2, "Problem Set 2: Membranes", "1 Submission, 1 File", "9 / 10", "")}</tbody></table>`,
);

export const BRIGHTSPACE_QUIZZES_LIST = page(
  "Quizzes",
  `${courseNav}<table summary="List of quizzes for this course"><tbody><tr><th scope="col">Quiz</th></tr>${quizRow(11, "Quiz 1: Cell Biology", "", "")}${quizRow(12, "Quiz 2: Genetics", "8 / 10", "")}</tbody></table>`,
);

function brightspacePages(overrides: Record<string, RecordedPage> = {}): RecordedSiteOptions {
  return {
    pages: {
      [`${BRIGHTSPACE_ORIGIN}/`]: page(
        "Home",
        `<h1>My courses</h1><ul><li><a href="/d2l/home/100">${BRIGHTSPACE_COURSE}</a></li></ul>`,
      ),
      [`${BRIGHTSPACE_ORIGIN}/d2l/home`]: page(
        "Home",
        `<h1>My courses</h1><ul><li><a href="/d2l/home/100">${BRIGHTSPACE_COURSE}</a></li></ul>`,
      ),
      [`${BRIGHTSPACE_ORIGIN}/d2l/home/100`]: page(
        BRIGHTSPACE_COURSE,
        `${courseNav}<ul><li><a href="/d2l/lms/dropbox/user/folders_list.d2l?ou=100">Assignments</a></li><li><a href="/d2l/lms/quizzing/user/quizzes_list.d2l?ou=100">Quizzes</a></li></ul>`,
      ),
      [BRIGHTSPACE_ASSIGNMENTS_URL]: BRIGHTSPACE_ASSIGNMENTS_LIST,
      [BRIGHTSPACE_QUIZZES_URL]: BRIGHTSPACE_QUIZZES_LIST,
      ...overrides,
    },
  };
}

export const BRIGHTSPACE_SITE = brightspacePages();
/** The assignments list never loads; the quizzes list does. */
export const BRIGHTSPACE_FAILING_LIST_SITE = brightspacePages({
  [BRIGHTSPACE_ASSIGNMENTS_URL]: unavailable(),
});

// ---------------------------------------------------------------------------------------------
// Canvas: a course with assignments and announcements.
// ---------------------------------------------------------------------------------------------

export const CANVAS_COURSE = "CHEM 110 General Chemistry";
export const CANVAS_ANNOUNCEMENTS = [
  {
    id: 41,
    title: "Exam room changed",
    message: "<p>The midterm moves to Room 101.</p><p>Bring a pencil.</p>",
    posted_at: "2036-02-08T15:00:00Z",
    html_url: `${CANVAS_ORIGIN}/courses/7/discussion_topics/41`,
  },
  {
    id: 42,
    title: "Lab safety reminder",
    message: "<p>Closed-toe shoes are required in lab from this week.</p>",
    posted_at: "2036-02-09T09:30:00Z",
    html_url: `${CANVAS_ORIGIN}/courses/7/discussion_topics/42`,
  },
];

const canvasCrumbs = `<nav id="breadcrumbs"><ul><li><a href="/"><span>Home</span></a></li><li><a href="/courses/7"><span>${CANVAS_COURSE}</span></a></li></ul></nav>`;

function canvasRow(id: number, title: string, due: string) {
  return `<li><div id="assignment_${id}" class="ig-row"><div class="ig-row__layout"><div class="ig-type-icon"><i class="icon-assignment"></i></div><div class="ig-info"><a href="/courses/7/assignments/${id}?session=${SESSION_VALUE}" class="ig-title">${title}</a></div><div class="ig-details"><div class="ig-details__item assignment-date-due" data-view="date-due">${due}</div><div class="ig-details__item js-score"><span class="screenreader-only">20 Points Possible</span><span aria-hidden="true">20 pts</span></div></div></div></div></li>`;
}

export const CANVAS_SITE: RecordedSiteOptions = {
  pages: {
    [`${CANVAS_ORIGIN}/`]: page(
      "Dashboard",
      `<h1>Dashboard</h1><ul><li><a href="/courses/7">${CANVAS_COURSE}</a></li></ul>`,
    ),
    [`${CANVAS_ORIGIN}/courses`]: page(
      "Courses",
      `<h1>Courses</h1><ul><li><a href="/courses/7">${CANVAS_COURSE}</a></li></ul>`,
    ),
    [`${CANVAS_ORIGIN}/courses/7`]: page(
      CANVAS_COURSE,
      `${canvasCrumbs}<ul><li><a href="/courses/7/assignments">Assignments</a></li><li><a href="/courses/7/announcements">Announcements</a></li></ul>`,
    ),
    [`${CANVAS_ORIGIN}/courses/7/assignments`]: page(
      "Assignments",
      `${canvasCrumbs}<div id="assignment_group_1" class="assignment_group"><div class="ig-header"><h2 class="ig-header-title"><button>Homework</button></h2></div><div id="assignment_group_1_assignments" class="assignment-list"><ul class="collectionViewItems ig-list">${canvasRow(11, "Stoichiometry Problem Set", "")}${canvasRow(12, "Lab 2: Titration Report", "")}</ul></div></div>`,
    ),
    [`${CANVAS_ORIGIN}/courses/7/announcements`]: page(
      "Announcements",
      `${canvasCrumbs}<h1>Announcements</h1><ul>${CANVAS_ANNOUNCEMENTS.map(
        (post) =>
          `<li><a href="/courses/7/discussion_topics/${post.id}">${post.title}</a><div>${post.message}</div><time datetime="${post.posted_at}">${post.posted_at}</time></li>`,
      ).join("")}</ul>`,
    ),
    [`${CANVAS_ORIGIN}/api/v1/announcements?context_codes[]=course_7`]: page(
      "Announcements",
      `<pre>${JSON.stringify(
        CANVAS_ANNOUNCEMENTS.map((post) => ({ ...post, context_code: "course_7" })),
      )
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")}</pre>`,
    ),
  },
};

// ---------------------------------------------------------------------------------------------
// WebAssign-like: the assignments list is reached through a link with a session in its query.
// ---------------------------------------------------------------------------------------------

export const WEBASSIGN_COURSE = "PHYS 150 Mechanics";
/** The session parameter is named like a password, as the real site's is. */
export const WEBASSIGN_SESSION_PARAM = "UserPass";
export const WEBASSIGN_LIST_URL = `${WEBASSIGN_ORIGIN}/v4cgi/student.pl?f=assignments&section=123&${WEBASSIGN_SESSION_PARAM}=${SESSION_VALUE}`;

function webassignRow(dep: number, title: string, score: string, due: string) {
  return `<tr data-test="assignment_${dep}"><th scope="row"><a data-analytics="my-assignment-link" href="/web/Student/Assignment-Responses/last?dep=${dep}&amp;${WEBASSIGN_SESSION_PARAM}=${SESSION_VALUE}">${title}</a></th><td data-test="due">${due}</td><td data-test="score">${score}</td></tr>`;
}

export const WEBASSIGN_SITE: RecordedSiteOptions = {
  pages: {
    [`${WEBASSIGN_ORIGIN}/`]: page(
      "Home",
      `<h1>My classes</h1><ul><li><a href="${WEBASSIGN_LIST_URL.replace(/&/g, "&amp;")}">${WEBASSIGN_COURSE}: My Assignments</a></li></ul>`,
    ),
    [WEBASSIGN_LIST_URL]: page(
      "My Assignments",
      `<a id="backNavBtn" data-section-id="123">${WEBASSIGN_COURSE}</a><table><tbody>${webassignRow(456, "Kinematics Homework", "5 / 10", "")}${webassignRow(457, "Forces Homework", "", "")}</tbody></table>`,
    ),
  },
};
