/** The Counselor's routine that keeps the Assignments dashboard current. The dashboard finds it by this name. */
export const ASSIGNMENT_SYNC_ROUTINE_NAME = "Assignment sync";

/** Every few hours, so a new or graded assignment shows up the same day. */
export const ASSIGNMENT_SYNC_ROUTINE_CRON = "0 */4 * * *";

export const ASSIGNMENT_SYNC_ROUTINE_PROMPT = `
Sync the learner's assignments to their Assignments dashboard. Find sync_assignments_page, save_assignments and report_assignment_sync with find_tool. For each saved school site, and each homework platform its courses link to (such as Gradescope or WebAssign), open every course's assignment list in your browser and call sync_assignments_page. When it has no reader for a page, read the page and call save_assignments with each assignment's own link. This is read-only: never submit, start, change or mark anything on a site. If a site needs a login, Duo or another check, ask the learner with request_takeover; if they can't finish, report needs_sign_in naming the site. End with report_assignment_sync. Post in this chat only when something needs the learner.
`.trim();
