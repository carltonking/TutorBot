import { hasCourseTutorInstructions, withCurrentTutorGuidance } from "@rakazo/core";
import type { PrismaClient } from "../database/client.js";
import { InstructionConflictError, writeBotInstructions } from "./bot-instructions.js";

/** Shown in the instruction history beside the version this replaced. */
export const TUTOR_METHOD_UPDATE_REASON = "Tutor method update";

/**
 * Saves the guidance a run adds to course tutors' instructions, so the settings show and edit
 * exactly what runs: an edit made to the older text would otherwise keep the older method.
 * Answers whether any bot changed. A bot edited meanwhile keeps its edit.
 */
export async function saveCurrentTutorGuidance(
  prisma: PrismaClient,
  bots: ReadonlyArray<{ id: string; instructions: string }>,
): Promise<boolean> {
  let changed = false;
  for (const bot of bots) {
    if (!hasCourseTutorInstructions(bot.instructions)) continue;
    const current = withCurrentTutorGuidance(bot.instructions);
    if (current === bot.instructions) continue;
    try {
      await prisma.$transaction((tx) =>
        writeBotInstructions(tx, {
          botId: bot.id,
          instructions: current,
          expectedInstructions: bot.instructions,
          reason: TUTOR_METHOD_UPDATE_REASON,
        }),
      );
      changed = true;
    } catch (error) {
      if (!(error instanceof InstructionConflictError)) throw error;
    }
  }
  return changed;
}
