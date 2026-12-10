import {
  assignmentSyncAnnouncementsNote,
  assignmentSyncGradeWeightsNote,
  assignmentSyncStatus,
  autoSyncDue,
  findCounselor,
  hasSyncLogin,
  holdSyncNotes,
  postRoutineNotice,
  SYNC_STOPPED_REASON,
  wakeRun,
} from "@rakazo/adapters";
import type { Actor, AssignmentSyncStatus } from "@rakazo/contracts";
import { CreateRoutineInput } from "@rakazo/contracts";
import {
  ASSIGNMENT_SYNC_ROUTINE_CRON,
  ASSIGNMENT_SYNC_ROUTINE_NAME,
  ASSIGNMENT_SYNC_ROUTINE_PROMPT,
  ClientError,
} from "@rakazo/core";
import { claimAssignmentSync, finishAssignmentSync, startAssignmentSync } from "@rakazo/db";
import type { RouterDeps } from "../router.js";
import type { RouterContext } from "../routes/context.js";
import {
  createRoutineAnnouncer,
  createRoutineTestRun,
  nextRoutineDate,
  routineNextRunAt,
  routineRowData,
  routineRunNowTarget,
} from "../routines/routines.js";

export const NO_COUNSELOR = "Add the Counselor to sync your assignments.";
export const NO_SYNC_LOGIN = "Sign in to a school site with the Counselor first.";

/** The schedule earlier releases gave the routine, moved to the current one when it still has it. */
const PREVIOUS_SYNC_CRONS = ["0 */4 * * *"];

type SyncRoutineRow = {
  id: string;
  prompt: string;
  crons: string[];
  timezone: string;
  active: boolean;
  endsAt: Date | null;
};

function findSyncRoutine(deps: RouterDeps, actor: Actor, counselorId: string) {
  return deps.prisma.routine.findFirst({
    where: { spaceId: actor.spaceId, botId: counselorId, name: ASSIGNMENT_SYNC_ROUTINE_NAME },
    orderBy: { createdAt: "asc" },
  });
}

/**
 * A routine stores its prompt when created, so an existing sync routine gets the current one, and
 * the current schedule when it still runs on a schedule an earlier release set. A schedule the
 * student changed, or a routine they paused or gave an end, keeps its timing.
 */
export async function refreshSyncRoutine<Row extends SyncRoutineRow>(
  prisma: Pick<RouterDeps["prisma"], "routine">,
  routine: Row,
): Promise<Row> {
  const oldSchedule =
    routine.active &&
    !routine.endsAt &&
    routine.crons.length === 1 &&
    PREVIOUS_SYNC_CRONS.includes(routine.crons[0] ?? "");
  if (routine.prompt === ASSIGNMENT_SYNC_ROUTINE_PROMPT && !oldSchedule) return routine;
  const crons = [ASSIGNMENT_SYNC_ROUTINE_CRON];
  const data = {
    prompt: ASSIGNMENT_SYNC_ROUTINE_PROMPT,
    ...(oldSchedule ? { crons, nextRunAt: nextRoutineDate(crons, routine.timezone) } : {}),
  };
  await prisma.routine.update({ where: { id: routine.id }, data });
  return { ...routine, ...data };
}

/**
 * The Counselor's assignment sync routine, set up now when it has none: every few hours in the
 * student's time zone. The Counselor's own prompt sets it up too; whichever comes first is kept.
 */
async function syncRoutine(
  deps: RouterDeps,
  repos: RouterContext["repos"],
  actor: Actor,
  counselorId: string,
  timezone: string | undefined,
) {
  const existing = await findSyncRoutine(deps, actor, counselorId);
  if (existing) return refreshSyncRoutine(deps.prisma, existing);
  const bot = await repos.getBot(actor, counselorId);
  const input = CreateRoutineInput.parse({
    botId: counselorId,
    name: ASSIGNMENT_SYNC_ROUTINE_NAME,
    prompt: ASSIGNMENT_SYNC_ROUTINE_PROMPT,
    crons: [ASSIGNMENT_SYNC_ROUTINE_CRON],
    ...(timezone ? { timezone } : {}),
    active: true,
    // It posts only when something needs the student, so its runs don't notify.
    notify: false,
  });
  const row = await deps.prisma.routine.create({
    data: routineRowData(actor, input, routineNextRunAt(input)),
  });
  await createRoutineAnnouncer(deps)(actor, bot, row);
  await postRoutineNotice(deps, {
    spaceId: actor.spaceId,
    threadId: row.threadId ?? bot.thread?.id,
    botId: bot.id,
    change: "created",
    name: row.name,
    routine: { webhookEnabled: row.webhookEnabled, active: row.active },
  });
  return row;
}

/**
 * "Sync now": runs the Counselor's sync routine at once, as its Run now does. A sync already
 * running is left to finish rather than started twice. With `whenDue` (opening the dashboard), it
 * starts one only when `autoSyncDue` says so, and answers with the status when nothing can sync.
 */
export async function syncAssignmentsNow(
  deps: RouterDeps,
  repos: RouterContext["repos"],
  actor: Actor,
  input: { timezone?: string; whenDue?: boolean },
): Promise<AssignmentSyncStatus> {
  const { timezone, whenDue } = input;
  // Only the caller's own rows: the actor carries more than the dashboard's owner.
  const owner = { spaceId: actor.spaceId, userId: actor.userId };
  if (timezone) {
    // Pages that name no time zone are read in the student's, so fill an empty one as the shell
    // does (preferences.adoptTimezone): one conditional statement, so a saved choice always wins.
    await deps.prisma.user.updateMany({
      where: { id: actor.userId, timezone: null },
      data: { timezone },
    });
  }
  const counselor = await findCounselor(deps.prisma, owner);
  if (!counselor) {
    if (whenDue) return assignmentSyncStatus(deps.prisma, owner);
    throw new ClientError("NOT_FOUND", NO_COUNSELOR);
  }
  if (!(await hasSyncLogin(deps.prisma, owner, counselor.id))) {
    if (whenDue) return assignmentSyncStatus(deps.prisma, owner);
    throw new ClientError("BAD_REQUEST", NO_SYNC_LOGIN);
  }
  // Checking and marking the sync as running happen under one lock, so two presses or opens at
  // once (a double click, two tabs) start one Counselor run instead of two. The call that loses
  // just answers with the sync the other one started.
  const started = await claimAssignmentSync(deps.prisma, owner, async (tx) => {
    const sync = await assignmentSyncStatus(tx, owner);
    return whenDue ? !autoSyncDue(sync) : sync.state === "running";
  });
  if (!started) {
    const routine = await findSyncRoutine(deps, actor, counselor.id);
    if (routine) await refreshSyncRoutine(deps.prisma, routine);
    return assignmentSyncStatus(deps.prisma, owner);
  }
  try {
    const routine = await syncRoutine(deps, repos, actor, counselor.id, timezone);
    const target = await routineRunNowTarget(deps.prisma, repos, actor, routine.id);
    const { run, notes } = await deps.prisma.$transaction(async (tx) => {
      const notes = await assignmentSyncAnnouncementsNote(tx, owner);
      const prompt =
        routine.prompt + notes.note + (await assignmentSyncGradeWeightsNote(tx, owner));
      return { run: await createRoutineTestRun(tx, actor, target, prompt, undefined), notes };
    });
    await startAssignmentSync(deps.prisma, owner, run.id);
    // Told once this run reports, so a run that fails leaves the note owed.
    await holdSyncNotes(deps.prisma, owner, notes.pending);
    await wakeRun(deps.jobs, run.id);
  } catch (error) {
    // The sync was marked running above; say it stopped instead of leaving it "running".
    await finishAssignmentSync(deps.prisma, owner, {
      state: "failed",
      reason: SYNC_STOPPED_REASON,
    });
    throw error;
  }
  return assignmentSyncStatus(deps.prisma, owner);
}
