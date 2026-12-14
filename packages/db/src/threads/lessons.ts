import type { LessonDetail, LessonPlan, LessonState } from "@rakazo/contracts";
import { LessonPlanSchema, MAX_OPEN_LESSONS, normalizeLessonTitle } from "@rakazo/contracts";
import { ClientError, WORKING_RUN_STATUSES } from "@rakazo/core";
import type { Prisma, PrismaClient } from "../database/client.js";
import { readJsonColumn } from "../database/json-column.js";
import { readStateFor, unreadFor } from "./thread-reads.js";

/** One of a course tutor's lessons: a thread of its own beside the tutor's course chat. */
export const LESSON_THREAD_KIND = "lesson";

export class LessonLimitError extends ClientError {
  constructor() {
    super(
      "CONFLICT",
      `This course already has ${MAX_OPEN_LESSONS} open lessons. Finish or close one first.`,
      "lesson_limit",
    );
    this.name = "LessonLimitError";
  }
}

/** The previous release made helper threads with the default kind, so the tutor link decides too. */
export function isLessonThread(thread: { kind: string; helperBotId: string | null }): boolean {
  return thread.kind === LESSON_THREAD_KIND && thread.helperBotId !== null;
}

/** Lessons of one tutor, open or done. */
export function lessonsOf(botId: string, open?: boolean): Prisma.ThreadWhereInput {
  return {
    helperBotId: botId,
    kind: LESSON_THREAD_KIND,
    ...(open === undefined ? {} : { resolvedAt: open ? null : { not: null } }),
  };
}

const lessonSelect = (userId: string) =>
  ({
    id: true,
    helperBotId: true,
    title: true,
    lessonPlan: true,
    resolvedAt: true,
    stateChangedAt: true,
    createdAt: true,
    reads: readStateFor(userId),
    messages: { orderBy: { seq: "desc" }, take: 1, select: { createdAt: true } },
    ...workingRun,
  }) satisfies Prisma.ThreadSelect;

type LessonRow = Prisma.ThreadGetPayload<{ select: ReturnType<typeof lessonSelect> }>;

/** Selects whether the tutor has a turn under way in the lesson, which makes it working. */
export const workingRun = {
  runs: { where: { status: { in: [...WORKING_RUN_STATUSES] } }, take: 1, select: { id: true } },
} satisfies Prisma.ThreadSelect;

/**
 * A lesson is done once resolved; otherwise working while the tutor has a turn under way in it,
 * read from its runs so it is never stale, and waiting on the learner the rest of the time. The
 * stored state records only the last open, finish or reopen.
 */
export function lessonStateOf(row: {
  resolvedAt: Date | null;
  runs: ReadonlyArray<unknown>;
}): LessonState {
  if (row.resolvedAt) return "done";
  return row.runs.length > 0 ? "working" : "waiting_on_learner";
}

export function lessonPlanOf(row: { id: string; lessonPlan: unknown }): LessonPlan {
  return readJsonColumn(
    LessonPlanSchema,
    row.lessonPlan ?? { steps: [] },
    { table: "threads", column: "lessonPlan", id: row.id },
    { fallback: { steps: [] } },
  );
}

function lessonDetail(row: LessonRow): LessonDetail {
  const times = [row.createdAt, row.stateChangedAt, row.messages[0]?.createdAt].filter(
    (time): time is Date => time instanceof Date,
  );
  return {
    id: row.id,
    botId: row.helperBotId ?? "",
    title: row.title ?? "",
    state: lessonStateOf(row),
    unread: unreadFor(row),
    updatedAt: new Date(Math.max(...times.map((time) => time.getTime()))).toISOString(),
    plan: lessonPlanOf(row),
    resolvedAt: row.resolvedAt?.toISOString() ?? null,
  };
}

/**
 * Lessons for one reader: open ones oldest first, or done ones newest first. Without a botId,
 * the open lessons of every tutor in the Space that is not archived.
 */
export async function listLessons(
  prisma: PrismaClient,
  input: { spaceId: string; botId?: string; userId: string; open: boolean },
): Promise<LessonDetail[]> {
  const rows = await prisma.thread.findMany({
    where: {
      spaceId: input.spaceId,
      ...(input.botId
        ? lessonsOf(input.botId, input.open)
        : { kind: LESSON_THREAD_KIND, resolvedAt: null, helperBot: { archivedAt: null } }),
    },
    orderBy: input.open ? { createdAt: "asc" } : { resolvedAt: "desc" },
    ...(input.botId ? { take: input.open ? MAX_OPEN_LESSONS * 2 : 50 } : {}),
    select: lessonSelect(input.userId),
  });
  return rows.map(lessonDetail);
}

export async function getLesson(
  prisma: PrismaClient,
  input: { spaceId: string; botId: string; threadId: string; userId: string },
): Promise<LessonDetail | undefined> {
  const row = await prisma.thread.findFirst({
    where: { id: input.threadId, spaceId: input.spaceId, ...lessonsOf(input.botId) },
    select: lessonSelect(input.userId),
  });
  return row ? lessonDetail(row) : undefined;
}

/**
 * Locks the tutor's course chat, which every change to how many lessons are open takes first,
 * so two at once cannot pass the limit. Undefined when the tutor has no chat.
 */
async function lockCourseChat(tx: Prisma.TransactionClient, botId: string) {
  const rows = await tx.$queryRaw<Array<{ id: string }>>`
    SELECT id FROM threads WHERE "botId" = ${botId} FOR UPDATE`;
  return rows[0]?.id;
}

/**
 * Opens a lesson, or answers the open lesson that already has this title, whatever its case or
 * punctuation. Refused past the per-course limit.
 */
export async function openLessonInTransaction(
  tx: Prisma.TransactionClient,
  input: {
    spaceId: string;
    userId: string;
    botId: string;
    title: string;
    state: Exclude<LessonState, "done">;
    now?: Date;
  },
): Promise<{ id: string; title: string; courseChatId: string; reused: boolean }> {
  const courseChatId = await lockCourseChat(tx, input.botId);
  if (!courseChatId) throw new ClientError("NOT_FOUND", "This tutor has no chat.");
  const open = await tx.thread.findMany({
    where: { spaceId: input.spaceId, ...lessonsOf(input.botId, true) },
    select: { id: true, title: true },
  });
  const wanted = normalizeLessonTitle(input.title);
  const same = open.find((lesson) => normalizeLessonTitle(lesson.title ?? "") === wanted);
  if (same) return { id: same.id, title: same.title ?? input.title, courseChatId, reused: true };
  if (open.length >= MAX_OPEN_LESSONS) throw new LessonLimitError();
  const now = input.now ?? new Date();
  const lesson = await tx.thread.create({
    data: {
      spaceId: input.spaceId,
      userId: input.userId,
      helperBotId: input.botId,
      kind: LESSON_THREAD_KIND,
      title: input.title,
      lessonState: input.state,
      lessonPlan: { steps: [] },
      stateChangedAt: now,
    },
    select: { id: true },
  });
  return { id: lesson.id, title: input.title, courseChatId, reused: false };
}

export function saveLessonPlan(prisma: PrismaClient, threadId: string, plan: LessonPlan) {
  return prisma.thread.update({
    where: { id: threadId },
    data: { lessonPlan: plan },
    select: { id: true },
  });
}

/** Marks an open lesson done; false when it was not open. */
export async function resolveLesson(
  prisma: Pick<PrismaClient, "thread">,
  lesson: { botId: string; threadId: string },
  now = new Date(),
): Promise<boolean> {
  const { count } = await prisma.thread.updateMany({
    where: { id: lesson.threadId, ...lessonsOf(lesson.botId, true) },
    data: { resolvedAt: now, lessonState: "done", stateChangedAt: now },
  });
  return count > 0;
}

/** Opens a done lesson again, within the per-course limit; false when it was not done. */
export function reopenLesson(
  prisma: PrismaClient,
  lesson: { spaceId: string; botId: string; threadId: string },
  now = new Date(),
): Promise<boolean> {
  return prisma.$transaction(async (tx) => {
    await lockCourseChat(tx, lesson.botId);
    const open = await tx.thread.count({
      where: { spaceId: lesson.spaceId, ...lessonsOf(lesson.botId, true) },
    });
    const done = await tx.thread.findFirst({
      where: { id: lesson.threadId, spaceId: lesson.spaceId, ...lessonsOf(lesson.botId, false) },
      select: { id: true },
    });
    if (!done) return false;
    if (open >= MAX_OPEN_LESSONS) throw new LessonLimitError();
    await tx.thread.updateMany({
      where: { id: done.id },
      data: { resolvedAt: null, lessonState: "waiting_on_learner", stateChangedAt: now },
    });
    return true;
  });
}
