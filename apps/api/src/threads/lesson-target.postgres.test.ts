import type { Actor } from "@rakazo/contracts";
import type { PrismaClient } from "@rakazo/db";
import { asSystem, createDb, IsolationError } from "@rakazo/db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { resolveThreadTarget } from "./thread-target.js";

const enabled = process.env.VERIFY_DATABASE === "1" && Boolean(process.env.DATABASE_URL);

describe.skipIf(!enabled)("a lesson as a chat target (PostgreSQL)", () => {
  const suffix = `${process.pid}-${Date.now()}`;
  const organizationId = `lesson-target-org-${suffix}`;
  const userId = `lesson-target-user-${suffix}`;
  const actor = (spaceId: string): Actor => ({
    userId,
    spaceId,
    email: `${userId}@example.test`,
    isDeploymentOwner: false,
  });
  const home = actor(`lesson-target-space-${suffix}`);
  const elsewhere = actor(`lesson-target-other-${suffix}`);
  let db: ReturnType<typeof createDb>;
  let prisma: PrismaClient;
  let tutorId: string;
  let lessonId: string;

  const thread = (data: { helperBotId: string; kind: string }) =>
    prisma.thread.create({ data: { spaceId: home.spaceId, userId, ...data } });

  beforeAll(async () => {
    db = createDb(process.env.DATABASE_URL!);
    prisma = asSystem(db.prisma);
    await prisma.organization.create({
      data: { id: organizationId, name: "School", slug: organizationId, createdAt: new Date() },
    });
    await prisma.user.create({
      data: { id: userId, name: "Learner", email: home.email, emailVerified: true },
    });
    for (const { spaceId } of [home, elsewhere])
      await prisma.space.create({ data: { id: spaceId, organizationId, name: spaceId } });
    const tutor = await prisma.bot.create({
      data: { spaceId: home.spaceId, userId, name: "Tutor", color: "#000000" },
    });
    tutorId = tutor.id;
    await prisma.thread.create({ data: { spaceId: home.spaceId, userId, botId: tutorId } });
    lessonId = (await thread({ helperBotId: tutorId, kind: "lesson" })).id;
  });

  afterAll(async () => {
    if (!db) return;
    await prisma.organization.deleteMany({ where: { id: organizationId } });
    await prisma.user.deleteMany({ where: { id: userId } });
    await db.prisma.$disconnect();
    await db.pool.end();
  });

  it("reaches the lesson's own thread through its tutor", async () => {
    await expect(
      resolveThreadTarget(prisma, home, { botId: tutorId, lessonId }),
    ).resolves.toMatchObject({ kind: "bot", botId: tutorId, threadId: lessonId, lessonId });
  });

  it("refuses the lesson from another Space", async () => {
    await expect(
      resolveThreadTarget(prisma, elsewhere, { botId: tutorId, lessonId }),
    ).rejects.toBeInstanceOf(IsolationError);
  });

  it("refuses a helper's thread, and a lesson named through another bot", async () => {
    const helper = await thread({ helperBotId: tutorId, kind: "helper" });
    const olderHelper = await thread({ helperBotId: tutorId, kind: "chat" });
    const other = await prisma.bot.create({
      data: { spaceId: home.spaceId, userId, name: "Other", color: "#000000" },
    });
    await prisma.thread.create({ data: { spaceId: home.spaceId, userId, botId: other.id } });
    for (const input of [
      { botId: tutorId, lessonId: helper.id },
      { botId: tutorId, lessonId: olderHelper.id },
      { botId: other.id, lessonId },
    ])
      await expect(resolveThreadTarget(prisma, home, input)).rejects.toBeInstanceOf(IsolationError);
  });
});
