import {
  assignmentDashboard,
  assignmentSyncStatus,
  assignmentView,
  setCourseTutor,
} from "@rakazo/adapters";
import type { Actor } from "@rakazo/contracts";
import { ClientError } from "@rakazo/core";
import { updateAssignmentStudentFields } from "@rakazo/db";
import { syncAssignmentsNow } from "../assignments/assignment-sync-now.js";
import type { RouterContext } from "./context.js";

/** The dashboard's owner: the caller, in their current Space. */
const ownerOf = (actor: Actor) => ({ spaceId: actor.spaceId, userId: actor.userId });

/**
 * The Assignments dashboard. Every procedure reads and writes only the caller's own rows in their
 * current Space: another member of the Space never sees or edits them.
 */
export function assignmentsRoutes(ctx: RouterContext) {
  const { deps, repos, authed } = ctx;
  return {
    assignments: {
      list: authed.assignments.list.handler(({ context }) =>
        assignmentDashboard(deps.prisma, ownerOf(context.actor)),
      ),
      update: authed.assignments.update.handler(async ({ context, input }) => {
        const { assignmentId, ...fields } = input;
        const row = await updateAssignmentStudentFields(
          deps.prisma,
          ownerOf(context.actor),
          assignmentId,
          fields,
        );
        if (!row) throw new ClientError("NOT_FOUND", "Assignment not found.");
        return assignmentView(row);
      }),
      setCourseTutor: authed.assignments.setCourseTutor.handler(async ({ context, input }) => {
        await setCourseTutor(deps.prisma, ownerOf(context.actor), input.courseId, input.botId);
        return { ok: true as const };
      }),
      syncStatus: authed.assignments.syncStatus.handler(({ context }) =>
        assignmentSyncStatus(deps.prisma, ownerOf(context.actor)),
      ),
      syncNow: authed.assignments.syncNow.handler(({ context, input }) =>
        syncAssignmentsNow(deps, repos, context.actor, input),
      ),
    },
  };
}
