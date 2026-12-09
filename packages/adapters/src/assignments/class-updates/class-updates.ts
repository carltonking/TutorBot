import type { BackgroundJob } from "@rakazo/adapter-kit";
import {
  assignmentReminderJob,
  assignmentReminderJobKey,
  classUpdatesJob,
  classUpdatesJobKey,
} from "@rakazo/adapter-kit";
import { COLLEGE_COUNSELOR_SPAWN_KEY } from "@rakazo/contracts";
import type { ClassNotice, CourseUpdatePlan } from "@rakazo/core";
import {
  classChange,
  classUpdatesDigest,
  classUpdateText,
  hasCourseTutorInstructions,
  inQuietHours,
  isOpenWork,
  matchCourseTutors,
  nextClassNotice,
  planCourseUpdate,
  quietHoursEnd,
  REMINDER_LEADS,
  reminderSchedule,
  sameClassNotice,
} from "@rakazo/core";
import type { AssignmentNoticeWrite, AssignmentOwner, ClassUpdateState, Prisma } from "@rakazo/db";
import {
  linkCourseTutor,
  loadClassUpdateState,
  lockClassUpdates,
  saveAssignmentNotices,
  THREAD_LOCK_TRANSACTION_OPTIONS,
} from "@rakazo/db";
import { bestEffort, getLogger } from "@rakazo/logging";
import type { ClassBot, ClassUpdateDeps, PostedNotice } from "./class-notice.js";
import {
  classSpeaker,
  classTimeZone,
  noticeKey,
  postNoticeInTransaction,
  signalNotices,
} from "./class-notice.js";

/** How long a sync may go without saving before its backup reports what it saved. */
export const CLASS_UPDATES_BACKUP_MS = 20 * 60_000;

type Assignment = ClassUpdateState["assignments"][number];

/**
 * Each course's tutor: the one it is linked to while that tutor is live, else one whose name or
 * brief names the course alone (see matchCourseTutors), which is then saved as its link.
 */
export async function courseTutors(
  db: Pick<Prisma.TransactionClient, "assignmentCourse">,
  owner: AssignmentOwner,
  state: Pick<ClassUpdateState, "courses" | "audience">,
): Promise<Map<string, string>> {
  const tutors = state.audience.bots.filter((bot) => hasCourseTutorInstructions(bot.instructions));
  const live = new Set(tutors.map((tutor) => tutor.id));
  const linked = new Map<string, string>();
  for (const course of state.courses)
    if (course.tutorBotId && live.has(course.tutorBotId)) linked.set(course.id, course.tutorBotId);
  const taken = new Set(linked.values());
  const unlinked = state.courses.filter((course) => !linked.has(course.id));
  const found = matchCourseTutors(
    unlinked,
    tutors.filter((tutor) => !taken.has(tutor.id)),
  );
  for (const course of unlinked) {
    const botId = found.get(course.id);
    if (!botId) continue;
    await linkCourseTutor(db, owner, course.id, botId, course.tutorBotId);
    linked.set(course.id, botId);
  }
  return linked;
}

function storedNotice(assignment: Assignment): ClassNotice | undefined {
  return assignment.notice ?? undefined;
}

/** What makes one course's update itself: a retry or a repeated sync finds the same key. */
function planParts(courseId: string, plan: CourseUpdatePlan): string[] {
  if (plan.kind === "first") return [courseId, "first"];
  return [
    courseId,
    ...plan.changes.map(
      ({ kind, assignment }) =>
        `${assignment.id}:${kind}:${assignment.dueAt?.toISOString() ?? ""}:${assignment.score ?? ""}`,
    ),
  ];
}

/**
 * The reminders an assignment needs once its due date is known: queued for each lead still ahead
 * when the date is new or moved, and removed once the work is done or past due.
 */
function reminderChanges(
  assignment: Assignment,
  now: Date,
  zone: string,
): {
  write?: Pick<AssignmentNoticeWrite, "remindersDueAt" | "remindedLeads">;
  jobs: BackgroundJob[];
  cancel: string[];
} {
  const queuedFor = assignment.notice?.remindersDueAt ?? null;
  const dueAt = assignment.dueAt;
  const keys = REMINDER_LEADS.map((lead) => assignmentReminderJobKey(assignment.id, lead.key));
  if (!dueAt || dueAt <= now || !isOpenWork(assignment)) {
    return queuedFor
      ? { write: { remindersDueAt: null, remindedLeads: [] }, jobs: [], cancel: keys }
      : { jobs: [], cancel: [] };
  }
  if (queuedFor?.getTime() === dueAt.getTime()) return { jobs: [], cancel: [] };
  const schedule = reminderSchedule(dueAt, now, zone);
  const jobs = schedule.map(({ lead, at }) =>
    assignmentReminderJob(assignment.id, lead, dueAt, at),
  );
  const queued = new Set(schedule.map(({ lead }) => assignmentReminderJobKey(assignment.id, lead)));
  return {
    write: { remindersDueAt: dueAt, remindedLeads: [] },
    jobs,
    cancel: keys.filter((key) => !queued.has(key)),
  };
}

/**
 * Tells the student what their last sync changed, from each class's tutor, and queues the
 * reminders for work now due. One message per course with news, in its tutor's chat; classes no
 * tutor manages share one message in the Counselor's chat. Composed from the saved assignments,
 * with no model run. Overnight it waits for the morning, and the queued update then reports
 * everything since. What the student was told is saved with the messages, under a lock, so a
 * retried job or a second sync never reports the same change twice.
 */
export async function announceClassUpdates(
  deps: ClassUpdateDeps,
  owner: AssignmentOwner,
): Promise<void> {
  const now = deps.now?.() ?? new Date();
  const posted = await deps.prisma.$transaction(async (tx) => {
    await lockClassUpdates(tx, owner);
    const state = await loadClassUpdateState(tx, owner);
    const zone = classTimeZone(state.audience);
    if (inQuietHours(now, zone)) {
      await deps.jobs.enqueueIn(tx, classUpdatesJob(owner, quietHoursEnd(now, zone)));
      return [];
    }
    const tutors = await courseTutors(tx, owner, state);
    const counselor = state.audience.bots.find(
      (bot) => bot.spawnKey === COLLEGE_COUNSELOR_SPAWN_KEY,
    );
    const byCourse = new Map<string, Assignment[]>();
    for (const assignment of state.assignments)
      byCourse.set(assignment.courseId, [...(byCourse.get(assignment.courseId) ?? []), assignment]);
    const firstSyncs = new Set<string>();
    const sync = state.audience.syncStartedAt?.toISOString() ?? "";
    const posts: { bot: ClassBot; text: string; key: string }[] = [];
    const digest: { name: string; plan: CourseUpdatePlan; parts: string[] }[] = [];
    for (const course of state.courses) {
      const items = (byCourse.get(course.id) ?? []).map((assignment) => ({
        assignment,
        notice: storedNotice(assignment),
      }));
      const plan = planCourseUpdate(items, now);
      if (plan?.kind === "first") firstSyncs.add(course.id);
      const speaker =
        plan && classSpeaker(state.audience, tutors.get(course.id) ?? null, counselor);
      if (!plan || !speaker) continue;
      if (speaker.id === counselor?.id) {
        digest.push({ name: course.name, plan, parts: planParts(course.id, plan) });
        continue;
      }
      posts.push({
        bot: speaker,
        text: classUpdateText(course.name, plan, zone),
        key: noticeKey(`class-update:${sync}`, planParts(course.id, plan)),
      });
    }
    if (digest.length && counselor)
      posts.push({
        bot: counselor,
        text: classUpdatesDigest(digest, zone),
        key: noticeKey(
          `class-update:${sync}`,
          digest.flatMap((course) => course.parts),
        ),
      });
    const notices: AssignmentNoticeWrite[] = [];
    const jobs: BackgroundJob[] = [];
    const cancels: string[] = [];
    for (const assignment of state.assignments) {
      const notice = storedNotice(assignment);
      const next = nextClassNotice(assignment, notice);
      // A course's first sync is summarized, so its assignments are not news one by one.
      const change = firstSyncs.has(assignment.courseId)
        ? undefined
        : classChange(assignment, notice, now);
      const reminders = reminderChanges(assignment, now, zone);
      jobs.push(...reminders.jobs);
      cancels.push(...reminders.cancel);
      if (notice && sameClassNotice(notice, next) && !change && !reminders.write) continue;
      notices.push({
        assignmentId: assignment.id,
        ...next,
        ...(change ? { change, changedAt: now } : {}),
        ...reminders.write,
      });
    }
    const committed: PostedNotice[] = [];
    for (const post of posts) {
      const notice = await postNoticeInTransaction(tx, owner, post);
      if (notice) committed.push(notice);
    }
    await saveAssignmentNotices(tx, owner, notices);
    if (jobs.length) await deps.jobs.enqueueManyIn(tx, jobs);
    for (const key of cancels) await deps.jobs.cancelIn(tx, key);
    // Done: the backup a save queued has nothing left to report.
    await deps.jobs.cancelIn(tx, classUpdatesJobKey(owner));
    return committed;
  }, THREAD_LOCK_TRANSACTION_OPTIONS);
  await signalNotices(deps, owner, posted);
}

/** How the assignment sync tools hand over to class updates. */
export interface ClassUpdateHooks {
  /** A sync saved assignments: queue the backup that reports them if the sync never ends. */
  saved(owner: AssignmentOwner): Promise<void>;
  /** A sync ended: report what it changed now. */
  syncEnded(owner: AssignmentOwner): Promise<void>;
}

/**
 * Neither hook fails or holds up the sync for long: the saved assignments are the record, and
 * whatever an update misses is still unreported at the next one.
 */
export function classUpdateHooks(deps: ClassUpdateDeps): ClassUpdateHooks {
  const at = (ms: number) => new Date((deps.now?.() ?? new Date()).getTime() + ms);
  return {
    saved: (owner) =>
      bestEffort(
        "queue the class updates backup",
        deps.jobs.enqueue(classUpdatesJob(owner, at(CLASS_UPDATES_BACKUP_MS))),
      ),
    async syncEnded(owner) {
      try {
        await announceClassUpdates(deps, owner);
      } catch (error) {
        getLogger().warn("class updates deferred to the queue", { error });
        await bestEffort("retry class updates", deps.jobs.enqueue(classUpdatesJob(owner, at(0))));
      }
    },
  };
}
