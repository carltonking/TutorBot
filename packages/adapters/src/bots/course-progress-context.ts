import {
  courseProgress,
  courseProgressText,
  formatLessonNote,
  hasCourseTutorInstructions,
  owedBeforeAsking,
  teachingStateText,
} from "@rakazo/core";
import type { PrismaClient, TeachingThread } from "@rakazo/db";
import { learnerTeaching, lessonPlanOf, listBotConceptProgress } from "@rakazo/db";
import { loadTeachingDebt } from "./teaching-debt.js";

/**
 * What a course tutor's recorded answers say is due, shaky and secure, what the product holds
 * it to before its next question, and in a lesson its title and plan, for its turn data, so
 * spaced review and the gates start from the product's record rather than the tutor's
 * recollection.
 */
export async function loadCourseProgressContext(
  prisma: PrismaClient,
  bot: { id: string; spaceId: string; instructions: string | null },
  learnerId: string,
  thread: TeachingThread,
  now: Date,
): Promise<string | undefined> {
  if (!hasCourseTutorInstructions(bot.instructions ?? undefined)) return undefined;
  const scope = { spaceId: bot.spaceId, botId: bot.id, userId: learnerId };
  const [concepts, debt, learner, lesson] = await Promise.all([
    listBotConceptProgress(prisma, scope),
    loadTeachingDebt(prisma, scope, thread, now),
    learnerTeaching(prisma, learnerId),
    thread.lesson
      ? prisma.thread.findUnique({
          where: { id: thread.id },
          select: { id: true, title: true, lessonPlan: true },
        })
      : undefined,
  ]);
  const owed = owedBeforeAsking(debt);
  const text = [
    lesson ? formatLessonNote({ title: lesson.title ?? "", plan: lessonPlanOf(lesson) }) : "",
    teachingStateText({ ...(owed ? { owed } : {}), teachFirst: learner.teachFirst }),
    courseProgressText(courseProgress(concepts, now)) ?? "",
  ]
    .filter(Boolean)
    .join("\n");
  return text || undefined;
}
