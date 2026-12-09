/** The Counselor's routine that keeps the Assignments dashboard current. The dashboard finds it by this name. */
export const ASSIGNMENT_SYNC_ROUTINE_NAME = "Assignment sync";

/** Every two hours, so a new or graded assignment shows up within the morning or afternoon. */
export const ASSIGNMENT_SYNC_ROUTINE_CRON = "0 */2 * * *";

/** How many times a day the default schedule runs the sync. */
export const ASSIGNMENT_SYNC_DEFAULT_RUNS_PER_DAY = 12;

/** Model usage of one sync run, as measured on TutorBot's default model. */
export const ASSIGNMENT_SYNC_RUN_COST_USD = 0.115;

/** About what a sync costs a day at this many runs, in dollars, such as "$1.38". */
export function assignmentSyncDailyCost(runsPerDay: number): string {
  return `$${(runsPerDay * ASSIGNMENT_SYNC_RUN_COST_USD).toFixed(2)}`;
}

export const ASSIGNMENT_SYNC_ROUTINE_PROMPT = `
Sync the learner's assignments to their Assignments dashboard. Find sync_assignments_page, save_assignments, save_course_updates and report_assignment_sync with find_tool. Cover every site: first the learner's saved school sites (list_secrets shows them with schoolSite), then each homework platform their courses link to. On each site, list the current term's courses and open each one's assignment list, plus its quizzes and discussions where the site keeps them on separate pages, and every page of a list that has more. Call sync_assignments_page on each list, and on a home or course page that shows no list: its warnings name the lists to open. When it has no reader for a page, read the page and call save_assignments, a page's assignments in one call; work posted only in an announcement or syllabus takes that page's link. Where a course has announcements or a news page, open it and save what is new there, and new materials or syllabus changes you pass, with save_course_updates. A page that times out or doesn't settle is often still loading: call sync_assignments_page on it again before skipping the site. Open each site yourself in this run; a tab left from an earlier run doesn't show where it stands. This is read-only: never submit, start, change or mark anything on a site. When a site asks to sign in, fill its saved login with browser_act fill_secret. Ask the learner with request_takeover only when no saved login works, a site's login keeps no fields (they sign in with Google or the school's SSO), or a Duo, CAPTCHA or other check needs them; if they can't finish, report needs_sign_in naming the site. End with report_assignment_sync once every site is done or time runs out: the dashboard counts the sites and courses read, and the report names any left to read first. Post in this chat only when something needs the learner, such as a site with their course work that isn't one of their school sites, which they can add when you ask.
`.trim();

/**
 * Added once to a scheduled sync run's task when its schedule runs more often than the default
 * and the learner has not been told what this schedule costs, such as one set before costs were.
 */
export function assignmentSyncScheduleCostPrompt(runsPerDay: number): string {
  return `\n\nThis schedule runs the sync about ${runsPerDay} times a day, about ${assignmentSyncDailyCost(runsPerDay)} of model usage a day (every 2 hours is about ${assignmentSyncDailyCost(ASSIGNMENT_SYNC_DEFAULT_RUNS_PER_DAY)}). The learner hasn't been told: tell them once in this chat, and offer to change it to every 2 hours.`;
}
