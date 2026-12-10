/** The Counselor's routine that keeps the Assignments dashboard current. The dashboard finds it by this name. */
export const ASSIGNMENT_SYNC_ROUTINE_NAME = "Assignment sync";

/** Every two hours, so a new or graded assignment shows up within the morning or afternoon. */
export const ASSIGNMENT_SYNC_ROUTINE_CRON = "0 */2 * * *";

/** How many times a day the default schedule runs the sync. */
export const ASSIGNMENT_SYNC_DEFAULT_RUNS_PER_DAY = 12;

/**
 * Model usage of one sync run of the current routine prompt on TutorBot's default model, as
 * measured; used until the learner's own runs have recorded usage.
 */
export const ASSIGNMENT_SYNC_RUN_COST_USD = 0.23;

/** About what a sync costs a day at this many runs, in dollars, such as "$2.76". */
export function assignmentSyncDailyCost(
  runsPerDay: number,
  runCostUsd = ASSIGNMENT_SYNC_RUN_COST_USD,
): string {
  return `$${(runsPerDay * runCostUsd).toFixed(2)}`;
}

export const ASSIGNMENT_SYNC_ROUTINE_PROMPT = `
Sync the learner's assignments to their Assignments dashboard. Find sync_assignments_page, save_assignments, save_course_updates and report_assignment_sync with find_tool. Cover every site: first the learner's saved school sites (list_secrets shows them with schoolSite), then each homework platform their courses link to. On each site, list the current term's courses and open each one's assignment list, plus its quizzes and discussions where the site keeps them on separate pages, and every page of a list that has more. Call sync_assignments_page on each list, and on a home or course page that shows no list: its warnings name the lists to open. Open a page you will call it on with browser_navigate snapshot false: a snapshot only adds what you don't read. When it has no reader for a page, read the page and call save_assignments, a page's assignments in one call; work posted only in an announcement or syllabus takes that page's link. Open course announcements or news pages only in a run that asks for them, and call sync_assignments_page on each; when that has no reader for one, save what is new there with save_course_updates. Save new materials or syllabus changes you pass with save_course_updates too. A page that times out or doesn't settle is often still loading: call sync_assignments_page on it again before skipping the site. Open each site yourself in this run; a tab left from an earlier run doesn't show where it stands. This is read-only: never submit, start, change or mark anything on a site. When a site asks to sign in, fill its saved login with browser_act fill_secret. Ask the learner with request_takeover only when no saved login works, a site's login keeps no fields (they sign in with Google or the school's SSO), or a Duo, CAPTCHA or other check needs them; if they can't finish, report needs_sign_in naming the site. End with report_assignment_sync once every site is done or time runs out: the dashboard counts the sites and courses read, and the report names any left to read first. Post in this chat only when something needs the learner, such as a site with their course work that isn't one of their school sites, which they can add when you ask.
`.trim();

/** Added to a sync run's task every few hours, so course announcements are read on a cadence. */
export const ASSIGNMENT_SYNC_ANNOUNCEMENTS_PROMPT =
  "\n\nThis run asks for announcements: open each course's announcements or news page.";

/**
 * Added to a sync run's task while some courses have no grade weights, so each course's syllabus
 * is read once and the dashboard can show a current grade.
 */
export function assignmentSyncGradeWeightsPrompt(courses: readonly string[]): string {
  return `\n\nThese courses have no grade weights yet: ${courses.join("; ")}. Open each one's syllabus once, on its course site or as a file there, and save how it weighs the grade with save_grade_weights (find it with find_tool); when a course has no syllabus or it gives no weights, save it with no categories. Then tell the learner once in this chat the weights you saved and the syllabus they came from.`;
}

/** A scheduled run has no schedule tool, so the learner asks for the change in the chat. */
const ASK_IN_CHAT =
  " A scheduled run can't change its schedule, so don't ask them to choose here: say that if they reply in this chat asking for it, you will change it.";

/**
 * Added once to a scheduled sync run's task when its schedule runs more often than the default
 * and the learner has not been told what this schedule costs, such as one set before costs were.
 */
export function assignmentSyncScheduleCostPrompt(
  runsPerDay: number,
  runCostUsd = ASSIGNMENT_SYNC_RUN_COST_USD,
): string {
  return `\n\nThis schedule runs the sync about ${runsPerDay} times a day, about ${assignmentSyncDailyCost(runsPerDay, runCostUsd)} of model usage a day (every 2 hours is about ${assignmentSyncDailyCost(ASSIGNMENT_SYNC_DEFAULT_RUNS_PER_DAY, runCostUsd)}). The learner hasn't been told: tell them once in this chat that every 2 hours is an option.${ASK_IN_CHAT}`;
}

/**
 * Added once to a scheduled sync run's task when the sync's measured daily cost has risen well
 * above the figure the learner was last told.
 */
export function assignmentSyncCostRisePrompt(
  runsPerDay: number,
  runCostUsd: number,
  toldDailyUsd: number,
): string {
  const slower =
    runsPerDay > ASSIGNMENT_SYNC_DEFAULT_RUNS_PER_DAY
      ? `, and that every 2 hours would cost about ${assignmentSyncDailyCost(ASSIGNMENT_SYNC_DEFAULT_RUNS_PER_DAY, runCostUsd)} a day.${ASK_IN_CHAT}`
      : "";
  return `\n\nThe sync now costs about $${runCostUsd.toFixed(2)} of model usage a run, about ${assignmentSyncDailyCost(runsPerDay, runCostUsd)} a day at ${runsPerDay} runs a day, up from the $${toldDailyUsd.toFixed(2)} a day the learner was last told. Tell them once in this chat${slower || "."}`;
}
