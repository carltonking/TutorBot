import { MAX_OPEN_LESSONS } from "@rakazo/contracts";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PrismaClient } from "../database/client.js";
import { createDb, createPool } from "../database/client.js";
import { asSystem } from "../database/row-security.js";
import {
  getLesson,
  LessonLimitError,
  listLessons,
  openLessonInTransaction,
  reopenLesson,
  resolveLesson,
  saveLessonPlan,
} from "./lessons.js";

const databaseUrl = process.env.DATABASE_URL;
const describePostgres = process.env.VERIFY_DATABASE && databaseUrl ? describe : describe.skip;

describePostgres("a course tutor's lessons (PostgreSQL)", () => {
  const suffix = `${process.pid}-${Date.now()}`;
  const organizationId = `lesson-org-${suffix}`;
  const spaceId = `lesson-space-${suffix}`;
  const userId = `lesson-user-${suffix}`;
  let db: ReturnType<typeof createDb>;
  let prisma: PrismaClient;
  let made = 0;

  beforeAll(async () => {
    db = createDb(databaseUrl!, { encryptContent: true });
    prisma = asSystem(db.prisma);
    await prisma.organization.create({
      data: { id: organizationId, name: "School", slug: organizationId, createdAt: new Date() },
    });
    await prisma.space.create({ data: { id: spaceId, organizationId, name: "Classes" } });
    await prisma.user.create({
      data: { id: userId, name: "Learner", email: `${userId}@example.test`, emailVerified: true },
    });
  });

  afterAll(async () => {
    if (!db) return;
    await prisma.organization.deleteMany({ where: { id: organizationId } });
    await prisma.user.deleteMany({ where: { id: userId } });
    await db.prisma.$disconnect();
    await db.pool.end();
  });

  async function tutor() {
    const botId = `lesson-bot-${suffix}-${++made}`;
    await prisma.bot.create({
      data: { id: botId, spaceId, userId, name: "Tutor", color: "#000000" },
    });
    await prisma.thread.create({ data: { spaceId, userId, botId } });
    const open = (title: string) =>
      prisma.$transaction((tx) =>
        openLessonInTransaction(tx, { spaceId, userId, botId, title, state: "working" }),
      );
    return { botId, open };
  }

  it("reuses the open lesson with the same title, whatever its case and punctuation", async () => {
    const t = await tutor();
    const first = await t.open("Chapter 3: Limits");
    const again = await t.open("chapter 3 - limits ");
    expect(again).toMatchObject({ id: first.id, reused: true });
    expect(await listLessons(prisma, { spaceId, botId: t.botId, userId, open: true })).toEqual([
      expect.objectContaining({
        id: first.id,
        title: "Chapter 3: Limits",
        state: "waiting_on_learner",
      }),
    ]);
  });

  it("refuses a lesson past the limit until one is done, and reopening past it too", async () => {
    const t = await tutor();
    const lessons = [];
    for (let index = 0; index < MAX_OPEN_LESSONS; index++)
      lessons.push(await t.open(`Unit ${index + 1}`));
    await expect(t.open("One more")).rejects.toBeInstanceOf(LessonLimitError);
    expect(await resolveLesson(prisma, { botId: t.botId, threadId: lessons[0]!.id })).toBe(true);
    await t.open("One more");
    const lesson = { spaceId, botId: t.botId, threadId: lessons[0]!.id };
    await expect(reopenLesson(prisma, lesson)).rejects.toBeInstanceOf(LessonLimitError);
  });

  it("keeps a lesson's title and plan sealed at rest", async () => {
    const t = await tutor();
    const lesson = await t.open("Derivatives");
    const plan = { steps: [{ text: "Power rule", status: "doing" as const }] };
    await saveLessonPlan(prisma, lesson.id, plan);
    // The app's own login sees no rows outside a request, so the stored row is read as the owner.
    const owner = createPool(process.env.DATABASE_MIGRATION_URL ?? databaseUrl!);
    const [stored] = await owner
      .query(`SELECT title, "lessonPlan"::text AS plan FROM threads WHERE id = $1`, [lesson.id])
      .then((result) => result.rows as Array<{ title: string; plan: string }>)
      .finally(() => owner.end());
    expect(stored!.title).not.toContain("Derivatives");
    expect(stored!.plan).not.toContain("Power rule");
    expect(
      await getLesson(prisma, { spaceId, botId: t.botId, threadId: lesson.id, userId }),
    ).toMatchObject({ title: "Derivatives", plan });
  });
});
