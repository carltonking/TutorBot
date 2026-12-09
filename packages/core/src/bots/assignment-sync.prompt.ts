/** The Counselor's routine that keeps the Assignments dashboard current. The dashboard finds it by this name. */
export const ASSIGNMENT_SYNC_ROUTINE_NAME = "Assignment sync";

/** Every two hours, so a new or graded assignment shows up within the morning or afternoon. */
export const ASSIGNMENT_SYNC_ROUTINE_CRON = "0 */2 * * *";

export const ASSIGNMENT_SYNC_ROUTINE_PROMPT = `
Sync the learner's assignments to their Assignments dashboard. Find sync_assignments_page, save_assignments and report_assignment_sync with find_tool. Start from the learner's saved school sites and the other school logins in your Vault (list_secrets), such as their LMS and homework platforms (Gradescope, WebAssign), plus each homework platform their courses link to. Open every course's assignment list in your browser and call sync_assignments_page. When it has no reader for a page, read the page and call save_assignments with each assignment's own link, a page's assignments in one call; work posted only in an announcement or syllabus takes that page's link, without due_at when none is given. A page that times out or doesn't settle is often still loading: call sync_assignments_page on it again before skipping the site. This is read-only: never submit, start, change or mark anything on a site. When a site asks to sign in, fill its saved login with browser_act fill_secret. Ask the learner with request_takeover only when no saved login works, a site's login has no password (it signs in with Google or the school's SSO), or a Duo, CAPTCHA or other check needs them; if they can't finish, report needs_sign_in naming the site. End with report_assignment_sync, its reason naming each site as synced, skipped or failed. Post in this chat only when something needs the learner.
`.trim();
