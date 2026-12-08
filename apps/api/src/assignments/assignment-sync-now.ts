import {
  assignmentSyncStatus,
  findCounselor,
  loadSchoolSites,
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
  routineNextRunAt,
  routineRowData,
  routineRunNowTarget,
} from "../routines/routines.js";

export const NO_COUNSELOR = "Add the Counselor to sync your assignments.";
export const NO_SCHOOL_SITES = "Add a school site in Connect apps first.";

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
  const existing = await deps.prisma.routine.findFirst({
    where: { spaceId: actor.spaceId, botId: counselorId, name: ASSIGNMENT_SYNC_ROUTINE_NAME },
    orderBy: { createdAt: "asc" },
  });
  if (existing) return existing;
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
 * running is left to finish rather than started twice.
 */
export async function syncAssignmentsNow(
  deps: RouterDeps,
  repos: RouterContext["repos"],
  actor: Actor,
  timezone: string | undefined,
): Promise<AssignmentSyncStatus> {
  // Only the caller's own rows: the actor carries more than the dashboard's owner.
  const owner = { spaceId: actor.spaceId, userId: actor.userId };
  const counselor = await findCounselor(deps.prisma, owner);
  if (!counselor) throw new ClientError("NOT_FOUND", NO_COUNSELOR);
  if (!(await loadSchoolSites(deps.prisma, owner)).length)
    throw new ClientError("BAD_REQUEST", NO_SCHOOL_SITES);
  // Checking and marking the sync as running happen under one lock, so two presses at once
  // (a double click, two tabs) start one Counselor run instead of two. The press that loses
  // just answers with the sync the other one started.
  const started = await claimAssignmentSync(
    deps.prisma,
    owner,
    async (tx) => (await assignmentSyncStatus(tx, owner)).state === "running",
  );
  if (!started) return assignmentSyncStatus(deps.prisma, owner);
  try {
    const routine = await syncRoutine(deps, repos, actor, counselor.id, timezone);
    const target = await routineRunNowTarget(deps.prisma, repos, actor, routine.id);
    const run = await deps.prisma.$transaction((tx) =>
      createRoutineTestRun(tx, actor, target, routine.prompt, undefined),
    );
    await startAssignmentSync(deps.prisma, owner, run.id);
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
