import { oc } from "@orpc/contract";
import * as z from "zod";
import { TimeZoneSchema } from "../account/preferences.js";
import {
  AssignmentDashboardSchema,
  AssignmentSchema,
  AssignmentSyncStatusSchema,
  SetCourseTutorInput,
  UpdateAssignmentInput,
} from "./assignments.js";

export const assignmentsRpc = {
  assignments: {
    /** The caller's own courses, assignments and sync state in the current Space. */
    list: oc.output(AssignmentDashboardSchema),
    /** Saves the student's own fields (minutes, priority, notes, done); platform fields are read-only. */
    update: oc.input(UpdateAssignmentInput).output(AssignmentSchema),
    /** Sets the tutor that manages a course; the automatic match never changes a choice made here. */
    setCourseTutor: oc.input(SetCourseTutorInput).output(z.object({ ok: z.literal(true) })),
    syncStatus: oc.output(AssignmentSyncStatusSchema),
    /**
     * Starts the Counselor's assignment sync now, setting up its routine first when it has none
     * and bringing an existing one's instructions and default schedule up to date.
     * The time zone is the student's, for the routine's schedule.
     */
    syncNow: oc
      .input(
        z.object({
          timezone: TimeZoneSchema.optional(),
          /**
           * Opening the dashboard: starts a sync only when none started in the last half hour,
           * and answers with the status instead of refusing when nothing can sync yet.
           */
          whenDue: z.boolean().optional(),
        }),
      )
      .output(AssignmentSyncStatusSchema),
  },
};
