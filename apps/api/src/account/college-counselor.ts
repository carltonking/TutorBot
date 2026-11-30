import type { Actor } from "@rakazo/contracts";
import { COLLEGE_COUNSELOR_SPAWN_KEY } from "@rakazo/contracts";
import { COLLEGE_COUNSELOR_INSTRUCTIONS } from "@rakazo/core";
import type { createRepos, PrismaClient } from "@rakazo/db";

/** One counselor in the member's private default Space, keyed independently of older starter bots. */
export async function ensureCollegeCounselor(
  prisma: PrismaClient,
  actor: Actor,
  createBot: ReturnType<typeof createRepos>["createBot"],
): Promise<string | null> {
  const space = await prisma.space.findFirst({
    where: {
      id: actor.spaceId,
      isDefault: true,
      createdByUserId: actor.userId,
      deletingAt: null,
      memberships: { every: { userId: actor.userId } },
    },
    select: { id: true },
  });
  if (!space) return null;

  const existing = await prisma.bot.findUnique({
    where: {
      spaceId_spawnKey: { spaceId: actor.spaceId, spawnKey: COLLEGE_COUNSELOR_SPAWN_KEY },
    },
    select: { id: true },
  });
  if (existing) return existing.id;

  const counselor = await createBot(actor, {
    name: "Counselor",
    description: "College planning, deadlines, and campus resources",
    instructions: COLLEGE_COUNSELOR_INSTRUCTIONS,
    spawnKey: COLLEGE_COUNSELOR_SPAWN_KEY,
    pinned: true,
    fleetManagement: true,
    notifyOnFinish: true,
    initialMessage: {
      role: "bot",
      blocks: [{ kind: "text", text: "Which college are you attending or planning to attend?" }],
    },
  });
  return counselor.id;
}
