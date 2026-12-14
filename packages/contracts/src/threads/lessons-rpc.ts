import { oc } from "@orpc/contract";
import * as z from "zod";
import { Id } from "../ids.js";
import { LessonDetailSchema, LessonSummarySchema, LessonTitleSchema } from "./lessons.js";

const lessonInput = z.object({ botId: Id, lessonId: Id });

export const lessonsRpc = {
  lessons: {
    /**
     * Open lessons for the sidebar, oldest first: one tutor's, or every tutor's in the Space
     * without botId. With done, that tutor's finished lessons instead, newest first.
     */
    list: oc
      .input(z.object({ botId: Id.optional(), done: z.literal(true).optional() }))
      .output(z.array(LessonSummarySchema)),
    get: oc.input(lessonInput).output(LessonDetailSchema),
    /** A lesson the learner opens; one already open with the same title is answered instead. */
    create: oc.input(z.object({ botId: Id, title: LessonTitleSchema })).output(LessonDetailSchema),
    resolve: oc.input(lessonInput).output(z.object({ ok: z.literal(true) })),
    reopen: oc.input(lessonInput).output(z.object({ ok: z.literal(true) })),
  },
};
