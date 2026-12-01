import { randomUUID } from "node:crypto";
import type { ArtifactStore, BackgroundJob } from "@rakazo/adapter-kit";
import type { PrismaClient } from "@rakazo/db";
import { asSystem, createDb, provisionMessagingIdentity, runAsSystem } from "@rakazo/db";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { reviewBotSources } from "./source-review.js";

const url = process.env.DATABASE_URL;
const describePostgres = process.env.VERIFY_DATABASE === "1" && url ? describe : describe.skip;
describePostgres("course file review (PostgreSQL)", () => {
  let db: ReturnType<typeof createDb>;
  let system: PrismaClient;
  let identity: { userId: string; spaceId: string; botId: string; threadId: string };
  const address = `sources-review-${randomUUID()}@rakazo.test`;
  const queued: BackgroundJob[] = [];
  const removedFiles: string[] = [];
  const deps = () => ({
    prisma: db.prisma,
    artifacts: {
      remove: vi.fn(async (key: string) => {
        removedFiles.push(key);
      }),
    } as unknown as ArtifactStore,
    jobs: {
      enqueue: vi.fn(async (job: BackgroundJob) => {
        queued.push(job);
      }),
    },
  });
  const reviews = () =>
    system.run.findMany({ where: { botId: identity.botId, trigger: "sources" } });

  async function addSource(
    name: string,
    data: Record<string, unknown> = {},
    pages: Array<[locator: string, text: string]> = [],
  ) {
    const artifact = await system.artifact.create({
      data: {
        spaceId: identity.spaceId,
        userId: identity.userId,
        botId: identity.botId,
        name,
        mimeType: "text/plain",
        size: 1,
        hash: name,
        storageKey: `key-${name}`,
        standalone: true,
      },
    });
    const source = await system.botSource.create({
      data: {
        spaceId: identity.spaceId,
        botId: identity.botId,
        artifactId: artifact.id,
        name,
        kind: "text",
        status: "ready",
        pageCount: pages.length || null,
        chunkCount: pages.length,
        ...data,
      },
    });
    await system.botSourceChunk.createMany({
      data: pages.map(([locator, text], ordinal) => ({
        sourceId: source.id,
        spaceId: identity.spaceId,
        botId: identity.botId,
        ordinal,
        position: ordinal + 1,
        locator,
        text,
      })),
    });
    return source;
  }

  beforeAll(async () => {
    db = createDb(url!);
    system = asSystem(db.prisma);
    const provisioned = await runAsSystem("source review fixture", () =>
      provisionMessagingIdentity(db.prisma, { provider: "email", address }),
    );
    identity = {
      userId: provisioned.userId,
      spaceId: provisioned.spaceId,
      botId: provisioned.botId,
      threadId: provisioned.threadId,
    };
  });
  afterAll(async () => {
    if (identity) {
      await system.messagingIdentity.deleteMany({ where: { address } });
      await system.organization.deleteMany({ where: { id: identity.spaceId } });
      await system.user.deleteMany({ where: { id: identity.userId } });
    }
    if (db) {
      await db.prisma.$disconnect();
      await db.pool.end();
    }
  });

  it("waits while a file is still being read, then reviews only the new ones in one run", async () => {
    const parsing = await addSource("Slow.pdf", { status: "parsing" });
    const old = await addSource("Old.pdf", { analyzedAt: new Date() });
    const fresh = await addSource("Week 1.pdf", {}, [
      ["p. 1", "Week 1 Cell Biology\nOverview"],
      ["p. 2", "Membranes and transport\nDiffusion"],
    ]);

    await reviewBotSources(deps(), identity.botId);
    expect(await reviews()).toHaveLength(0);
    const again = queued.at(-1);
    expect(again).toMatchObject({
      name: "sources.review",
      payload: { botId: identity.botId },
      replaceKey: `sources-review:${identity.botId}`,
    });
    expect(again?.availableAt?.getTime()).toBeGreaterThan(Date.now() + 10_000);
    expect(
      (await system.botSource.findUniqueOrThrow({ where: { id: fresh.id } })).analyzedAt,
    ).toBeNull();

    await system.botSource.update({ where: { id: parsing.id }, data: { status: "ready" } });
    await reviewBotSources(deps(), identity.botId);
    const [run] = await reviews();
    const task = await system.task.findUniqueOrThrow({ where: { id: run!.taskId } });
    expect(task.prompt).toContain(`"Week 1.pdf" (id ${fresh.id}, 2 pages)`);
    expect(task.prompt).toContain("p. 1: Week 1 Cell Biology\np. 2: Membranes and transport");
    expect(task.prompt).toContain('- "Slow.pdf"');
    expect(task.prompt).not.toContain(old.id);
    expect(queued.at(-1)).toMatchObject({ name: "run.continue", payload: { runId: run!.id } });
    const analyzed = await system.botSource.count({
      where: { botId: identity.botId, analyzedAt: null },
    });
    expect(analyzed).toBe(0);
  });

  it("starts one run however often it runs, and drops the notes of a removed file once", async () => {
    const before = (await reviews()).length;
    await reviewBotSources(deps(), identity.botId);
    expect(await reviews()).toHaveLength(before);

    const gone = await addSource("Gone.pdf", { analyzedAt: new Date(), removedAt: new Date() });
    const never = await addSource("Never.pdf", { removedAt: new Date() });
    await Promise.all([
      reviewBotSources(deps(), identity.botId),
      reviewBotSources(deps(), identity.botId),
    ]);
    const runs = await reviews();
    expect(runs).toHaveLength(before + 1);
    const task = await system.task.findUniqueOrThrow({ where: { id: runs.at(-1)!.taskId } });
    expect(task.prompt).toContain("Gone.pdf");
    expect(task.prompt).not.toContain("Never.pdf");
    expect(await system.botSource.count({ where: { id: { in: [gone.id, never.id] } } })).toBe(0);
    expect(removedFiles).toEqual(expect.arrayContaining(["key-Gone.pdf", "key-Never.pdf"]));
  });
});
