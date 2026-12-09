import { courseProgress, courseProgressText, hasCourseTutorInstructions } from "@rakazo/core";
import type { PrismaClient } from "@rakazo/db";
import { listBotConceptProgress } from "@rakazo/db";

/**
 * What a course tutor's recorded answers say is due, shaky and secure, for its turn data, so
 * spaced review starts from the product's record rather than the tutor's recollection.
 */
export async function loadCourseProgressContext(
  prisma: PrismaClient,
  bot: { id: string; spaceId: string; instructions: string | null },
  now: Date,
): Promise<string | undefined> {
  if (!hasCourseTutorInstructions(bot.instructions ?? undefined)) return undefined;
  const concepts = await listBotConceptProgress(prisma, { spaceId: bot.spaceId, botId: bot.id });
  return courseProgressText(courseProgress(concepts, now));
}
