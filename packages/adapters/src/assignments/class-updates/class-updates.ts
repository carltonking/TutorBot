import type { BackgroundJob } from "@rakazo/adapter-kit";
import {
  assignmentReminderJob,
  assignmentReminderJobKey,
  classUpdatesJob,
  classUpdatesJobKey,
} from "@rakazo/adapter-kit";
import { COLLEGE_COUNSELOR_SPAWN_KEY, isCourseUpdateKind } from "@rakazo/contracts";
import type {
  ClassAssignment,
  ClassCourseUpdate,
  ClassNotice,
  CourseUpdatePlan,
} from "@rakazo/core";
import {
  ClientError,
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
import type {
  AssignmentNoticeWrite,
  AssignmentOwner,
  ClassUpdateState,
  Prisma,
  PrismaClient,
} from "@rakazo/db";
import {
  chooseCourseTutor,
  linkCourseTutor,
  loadClassUpdateState,
  lockClassUpdates,
  MISSED_REMINDER_PREFIX,
  markCourseUpdatesTold,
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
type CourseRow = ClassUpdateState["courses"][number];
type CoursePost = ClassUpdateState["updates"][number];

/** A post first seen this long after it went up is history, not news. */
const OLD_POST_MS = 7 * 86_400_000;

/**
 * Each course's tutor: the one the student chose on the Dashboard, else the one it is linked to
 * while that tutor is live, else one whose name or brief names the course alone (see
 * matchCourseTutors), which is then saved as its link. A course the student chose no tutor for
 * stays with the Counselor, and the automatic match never changes their choice.
 */
export async function courseTutors(
  db: Pick<Prisma.TransactionClient, "assignmentCourse">,
  owner: AssignmentOwner,
  state: {
    courses: readonly (Pick<CourseRow, "id" | "name" | "code" | "tutorBotId"> & {
      tutorManual?: boolean;
    })[];
    audience: Pick<ClassUpdateState["audience"], "bots">;
  },
): Promise<Map<string, string>> {
  const tutors = state.audience.bots.filter((bot) => hasCourseTutorInstructions(bot.instructions));
  const live = new Set(tutors.map((tutor) => tutor.id));
  const linked = new Map<string, string>();
  for (const course of state.courses)
    if (course.tutorBotId && live.has(course.tutorBotId)) linked.set(course.id, course.tutorBotId);
  const taken = new Set(linked.values());
  const unlinked = state.courses.filter((course) => !linked.has(course.id) && !course.tutorManual);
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

/** The student's own live course tutors, which they can pick to manage a course. */
export async function courseTutorChoices(
  db: Pick<PrismaClient, "bot">,
  owner: AssignmentOwner,
): Promise<{ id: string; name: string }[]> {
  const bots = await db.bot.findMany({
    where: { spaceId: owner.spaceId, userId: owner.userId, archivedAt: null },
    select: { id: true, name: true, instructions: true },
    orderBy: { name: "asc" },
  });
  return bots
    .filter((bot) => hasCourseTutorInstructions(bot.instructions))
    .map(({ id, name }) => ({ id, name }));
}

/**
 * The student's choice of tutor for one of their courses, or null to leave it with the
 * Counselor. Only their own course and one of their own live course tutors; the automatic
 * match never changes the choice afterwards.
 */
export async function setCourseTutor(
  db: Pick<PrismaClient, "bot" | "assignmentCourse">,
  owner: AssignmentOwner,
  courseId: string,
  botId: string | null,
): Promise<void> {
  if (botId && !(await courseTutorChoices(db, owner)).some((tutor) => tutor.id === botId))
    throw new ClientError("NOT_FOUND", "Tutor not found.");
  if (!(await chooseCourseTutor(db, owner, courseId, botId)))
    throw new ClientError("NOT_FOUND", "Course not found.");
}

function storedNotice(assignment: Assignment): ClassNotice | undefined {
  return assignment.notice ?? undefined;
}

/**
 * Whether each open assignment is still on its course's list. The last finished sync read the
 * list when it saved one of the assignment's course mates from the same platform, on a site it
 * read; an assignment that read left out is unlisted from that sync on, and gone once a later
 * sync's read leaves it out too. A site the sync could not read decides nothing.
 */
function listings(
  state: ClassUpdateState,
): Map<string, { unlistedAt: Date | null; gone: boolean }> {
  const result = new Map<string, { unlistedAt: Date | null; gone: boolean }>();
  const sync = state.lastSync;
  const latest = new Map<string, number>();
  const group = (assignment: Assignment) => `${assignment.courseId}\n${assignment.platform}`;
  for (const assignment of state.assignments) {
    const key = group(assignment);
    latest.set(key, Math.max(latest.get(key) ?? 0, assignment.lastSeenAt.getTime()));
  }
  for (const assignment of state.assignments) {
    const notice = assignment.notice;
    const kept = { unlistedAt: notice?.unlistedAt ?? null, gone: notice?.listed === false };
    if (!sync || !notice) {
      result.set(assignment.id, kept);
      continue;
    }
    const listRead =
      sync.platforms.has(assignment.platform) &&
      (latest.get(group(assignment)) ?? 0) >= sync.startedAt.getTime();
    const seen = assignment.lastSeenAt >= sync.startedAt;
    if (seen) result.set(assignment.id, { unlistedAt: null, gone: false });
    else if (!listRead || !isOpenWork(assignment)) result.set(assignment.id, kept);
    else if (!kept.unlistedAt)
      result.set(assignment.id, { unlistedAt: sync.startedAt, gone: false });
    else
      result.set(assignment.id, {
        unlistedAt: kept.unlistedAt,
        gone: sync.startedAt > kept.unlistedAt,
      });
  }
  return result;
}

/**
 * The course's posts the student should hear of now: new ones, and ones whose page says they were
 * edited since. A post that went up long before the sync first saw it is history: it is marked
 * heard without a line.
 */
function postNews(posts: readonly CoursePost[], now: Date) {
  const news: ClassCourseUpdate[] = [];
  const told: { id: string; fingerprint: string | null }[] = [];
  // The first read of a course's posts: only those dated within the week are news.
  const firstRead = posts.every((post) => post.toldAt === null);
  for (const post of posts) {
    const edited =
      post.toldAt !== null &&
      post.fingerprint !== null &&
      post.fingerprint !== post.toldFingerprint;
    if (post.toldAt !== null && !edited) continue;
    told.push({ id: post.id, fingerprint: post.fingerprint });
    if (!edited && firstRead && !post.postedAt) continue;
    const posted = post.postedAt ?? post.firstSeenAt;
    if (!edited && post.firstSeenAt.getTime() - posted.getTime() > OLD_POST_MS) continue;
    if (!edited && now.getTime() - posted.getTime() > OLD_POST_MS) continue;
    news.push({
      id: post.id,
      kind: isCourseUpdateKind(post.kind) ? post.kind : "announcement",
      title: post.title,
      url: post.url,
      postedAt: post.postedAt,
      edited,
    });
  }
  return { news, told };
}

/** What makes one course's update itself: a retry or a repeated sync finds the same key. */
function planParts(courseId: string, plan: CourseUpdatePlan): string[] {
  if (plan.kind === "first") return [courseId, "first"];
  return [
    courseId,
    ...plan.changes.map(
      ({ kind, assignment }) =>
        `${assignment.id}:${kind}:${assignment.dueAt?.toISOString() ?? ""}:${assignment.score ?? ""}:${assignment.title}`,
    ),
    ...plan.updates.map((update) => `${update.id}:${update.edited ? "edited" : "new"}`),
  ];
}

/**
 * The reminders an assignment needs once its due date is known: queued for each lead still ahead
 * when the date is new or moved, and removed once the work is done, gone from its list or past
 * due. A reminder kept for the catch-up stays until the catch-up sends it.
 */
function reminderChanges(
  assignment: Assignment,
  gone: boolean,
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
  const missed = assignment.notice?.remindedLeads.some((lead) =>
    lead.startsWith(MISSED_REMINDER_PREFIX),
  );
  if (!dueAt || gone || !isOpenWork(assignment) || (dueAt <= now && !missed)) {
    return queuedFor
      ? { write: { remindersDueAt: null, remindedLeads: [] }, jobs: [], cancel: keys }
      : { jobs: [], cancel: [] };
  }
  if (queuedFor?.getTime() === dueAt.getTime() || dueAt <= now) return { jobs: [], cancel: [] };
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
 * tutor manages share one message in the Counselor's chat. Composed from the saved assignments
 * and course posts, with no model run. Overnight it waits for the morning, and the queued update
 * then reports everything since. What the student was told is saved with the messages, under a
 * lock, so a retried job or a second sync never reports the same change twice.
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
    const listed = listings(state);
    const view = (assignment: Assignment): ClassAssignment => ({
      ...assignment,
      gone: listed.get(assignment.id)?.gone ?? false,
    });
    const byCourse = new Map<string, Assignment[]>();
    for (const assignment of state.assignments)
      byCourse.set(assignment.courseId, [...(byCourse.get(assignment.courseId) ?? []), assignment]);
    const postsByCourse = new Map<string, CoursePost[]>();
    for (const post of state.updates)
      postsByCourse.set(post.courseId, [...(postsByCourse.get(post.courseId) ?? []), post]);
    const firstSyncs = new Set<string>();
    const sync = state.audience.syncStartedAt?.toISOString() ?? "";
    const posts: { bot: ClassBot; text: string; key: string }[] = [];
    const digest: { name: string; plan: CourseUpdatePlan; parts: string[] }[] = [];
    const toldPosts: { id: string; fingerprint: string | null }[] = [];
    for (const course of state.courses) {
      const items = (byCourse.get(course.id) ?? []).map((assignment) => ({
        assignment: view(assignment),
        notice: storedNotice(assignment),
      }));
      const { news, told } = postNews(postsByCourse.get(course.id) ?? [], now);
      const plan = planCourseUpdate(items, now, news);
      if (plan?.kind === "first") firstSyncs.add(course.id);
      const speaker =
        plan && classSpeaker(state.audience, tutors.get(course.id) ?? null, counselor);
      // Heard or not, a post is not news twice: with nobody to speak, it is left behind too.
      toldPosts.push(...told);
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
      const current = view(assignment);
      const listing = listed.get(assignment.id);
      const next = nextClassNotice(current, notice, now);
      // A course's first sync is summarized, so its assignments are not news one by one.
      const change = firstSyncs.has(assignment.courseId)
        ? undefined
        : classChange(current, notice, now);
      const reminders = reminderChanges(assignment, current.gone ?? false, now, zone);
      jobs.push(...reminders.jobs);
      cancels.push(...reminders.cancel);
      const unlistedAt = listing?.unlistedAt ?? null;
      const sameListing =
        (assignment.notice?.unlistedAt?.getTime() ?? null) === (unlistedAt?.getTime() ?? null);
      if (notice && sameClassNotice(notice, next) && sameListing && !change && !reminders.write)
        continue;
      notices.push({
        assignmentId: assignment.id,
        dueAt: next.dueAt,
        status: next.status,
        score: next.score,
        title: next.title ?? null,
        listed: next.listed ?? true,
        unlistedAt,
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
    await markCourseUpdatesTold(tx, owner, toldPosts, now);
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
