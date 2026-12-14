import type { Actor, LessonDetail, LessonSummary } from "@rakazo/contracts";
import { ClientError, hasCourseTutorInstructions } from "@rakazo/core";
import {
  getLesson,
  IsolationError,
  listLessons,
  openLessonInTransaction,
  reopenLesson,
  resolveLesson,
} from "@rakazo/db";
import type { RouterContext } from "./context.js";

function summary({ plan: _plan, resolvedAt: _resolvedAt, ...lesson }: LessonDetail): LessonSummary {
  return lesson;
}

export function lessonsRoutes(ctx: RouterContext) {
  const { deps, repos, authed } = ctx;
  /** Lessons are reached through their tutor, by whoever can reach its chat. */
  const lessonOf = async (actor: Actor, input: { botId: string; lessonId: string }) => {
    const bot = await repos.getBot(actor, input.botId, { includeArchived: true });
    const lesson = await getLesson(deps.prisma, {
      spaceId: actor.spaceId,
      botId: bot.id,
      threadId: input.lessonId,
      userId: actor.userId,
    });
    if (!lesson) throw new IsolationError();
    return lesson;
  };
  return {
    lessons: {
      list: authed.lessons.list.handler(async ({ context, input }) => {
        const { actor } = context;
        if (input.botId) await repos.getBot(actor, input.botId, { includeArchived: true });
        const lessons = await listLessons(deps.prisma, {
          spaceId: actor.spaceId,
          ...(input.botId ? { botId: input.botId } : {}),
          userId: actor.userId,
          open: !(input.botId && input.done),
        });
        return lessons.map(summary);
      }),
      get: authed.lessons.get.handler(({ context, input }) => lessonOf(context.actor, input)),
      create: authed.lessons.create.handler(async ({ context, input }) => {
        const { actor } = context;
        const bot = await repos.getBot(actor, input.botId);
        if (!hasCourseTutorInstructions(bot.instructions ?? undefined))
          throw new ClientError("BAD_REQUEST", "Only a course tutor has lessons.");
        const opened = await deps.prisma.$transaction((tx) =>
          openLessonInTransaction(tx, {
            spaceId: actor.spaceId,
            userId: actor.userId,
            botId: bot.id,
            title: input.title,
            state: "waiting_on_learner",
          }),
        );
        return lessonOf(actor, { botId: bot.id, lessonId: opened.id });
      }),
      resolve: authed.lessons.resolve.handler(async ({ context, input }) => {
        const lesson = await lessonOf(context.actor, input);
        await resolveLesson(deps.prisma, { botId: lesson.botId, threadId: lesson.id });
        return { ok: true as const };
      }),
      reopen: authed.lessons.reopen.handler(async ({ context, input }) => {
        const lesson = await lessonOf(context.actor, input);
        await reopenLesson(deps.prisma, {
          spaceId: context.actor.spaceId,
          botId: lesson.botId,
          threadId: lesson.id,
        });
        return { ok: true as const };
      }),
    },
  };
}
