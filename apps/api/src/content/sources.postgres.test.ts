import type { ArtifactStore, JobPublisher } from "@rakazo/adapter-kit";
import type { Actor } from "@rakazo/contracts";
import type { PrismaClient } from "@rakazo/db";
import { asSystem, createDb, runAsTenant, searchBotSources } from "@rakazo/db";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { listSources, removeSource, uploadSource } from "./sources.js";

const databaseUrl = process.env.DATABASE_URL;
const describePostgres = process.env.VERIFY_DATABASE && databaseUrl ? describe : describe.skip;

describePostgres("bot sources (PostgreSQL)", () => {
  const suffix = `${process.pid}-${Date.now()}`;
  const userId = `sources-user-${suffix}`;
  const organizationId = `sources-org-${suffix}`;
  const spaceId = `sources-space-${suffix}`;
  const actor: Actor = {
    userId,
    spaceId,
    email: `${userId}@rakazo.test`,
    isDeploymentOwner: false,
  };
  const blobs = new Map<string, Uint8Array>();
  const artifacts = {
    async put({ bytes }: { bytes: Uint8Array }) {
      const id = `blob-${blobs.size + 1}`;
      blobs.set(id, bytes);
      return { id, hash: id };
    },
    async get(id: string) {
      return blobs.get(id)!;
    },
    async remove(id: string) {
      blobs.delete(id);
    },
  } as unknown as ArtifactStore;
  const queued = new Set<string>();
  const jobs = {
    async enqueueIn(_tx: unknown, job: { replaceKey?: string }) {
      queued.add(job.replaceKey!);
    },
    async enqueue(job: { replaceKey?: string }) {
      queued.add(job.replaceKey!);
    },
    async cancel(key: string) {
      queued.delete(key);
    },
  } as unknown as JobPublisher;
  let prisma: PrismaClient;
  let system: PrismaClient;
  let close: () => Promise<void>;
  let botId: string;
  const deps = () => ({ prisma, artifacts, jobs, maxSourceUploadSizeBytes: 1024 * 1024 });
  const upload = (name: string, content: string) =>
    runAsTenant(actor, () =>
      uploadSource(deps(), actor, {
        botId,
        name,
        mimeType: "application/octet-stream",
        contentBase64: Buffer.from(content).toString("base64"),
      }),
    );
  const statusOf = (id: string) =>
    system.botSource.findUniqueOrThrow({ where: { id } }).then((row) => row.status);

  beforeAll(async () => {
    const db = createDb(databaseUrl!);
    prisma = db.prisma;
    system = asSystem(prisma);
    close = async () => {
      await db.prisma.$disconnect();
      await db.pool.end();
    };
    await system.user.create({
      data: { id: userId, name: userId, email: `${userId}@rakazo.test`, emailVerified: false },
    });
    await system.organization.create({
      data: {
        id: organizationId,
        name: "Sources Org",
        slug: organizationId,
        createdAt: new Date(),
      },
    });
    await system.space.create({
      data: { id: spaceId, organizationId, name: "General", isDefault: true },
    });
    botId = (await system.bot.create({ data: { spaceId, userId, name: "Tutor", color: "blue" } }))
      .id;
  });

  afterAll(async () => {
    if (!prisma) return;
    await system.organization.deleteMany({ where: { id: organizationId } });
    await system.user.deleteMany({ where: { id: userId } });
    await close();
  });

  it("parses an upload into searchable located text, then removes it with its file and job", async () => {
    const source = await upload(
      "Week 1.md",
      "# Osmosis\nWater crosses a membrane.\n# Diffusion\nSolutes spread out.",
    );
    expect(source).toMatchObject({ name: "Week 1.md", kind: "text", status: "parsing" });
    expect(queued.has(`source-parse:${source.id}`)).toBe(true);
    await vi.waitFor(async () => expect(await statusOf(source.id)).toBe("ready"));
    expect(queued.has(`source-parse:${source.id}`)).toBe(false);
    expect(queued.has(`sources-review:${botId}`)).toBe(true);
    expect(queued.has(`sources-embed:${source.id}`)).toBe(true);

    const hits = await runAsTenant(actor, () =>
      searchBotSources(prisma, { spaceId, botId }, { query: "membrane", limit: 5 }),
    );
    expect(hits.map((hit) => [hit.sourceName, hit.locator])).toEqual([["Week 1.md", "Osmosis"]]);
    const [listed] = await runAsTenant(actor, () => listSources(deps(), actor, botId));
    expect(listed).toMatchObject({ id: source.id, status: "ready", size: expect.any(Number) });

    await runAsTenant(actor, () => removeSource(deps(), actor, { botId, sourceId: source.id }));
    expect(await system.botSource.count({ where: { botId } })).toBe(0);
    expect(await system.botSourceChunk.count({ where: { botId } })).toBe(0);
    expect(blobs.size).toBe(0);
  });

  it("hides a file the bot already reviewed at once and keeps it until its notes are dropped", async () => {
    const source = await upload("Week 2.md", "# Gravity\nMass attracts mass.");
    await vi.waitFor(async () => expect(await statusOf(source.id)).toBe("ready"));
    await system.botSource.update({ where: { id: source.id }, data: { analyzedAt: new Date() } });
    queued.clear();

    await runAsTenant(actor, () => removeSource(deps(), actor, { botId, sourceId: source.id }));
    expect(await runAsTenant(actor, () => listSources(deps(), actor, botId))).toEqual([]);
    expect(
      await runAsTenant(actor, () =>
        searchBotSources(prisma, { spaceId, botId }, { query: "gravity", limit: 5 }),
      ),
    ).toEqual([]);
    expect(await system.botSourceChunk.count({ where: { sourceId: source.id } })).toBe(0);
    expect(
      await system.botSource.count({ where: { id: source.id, removedAt: { not: null } } }),
    ).toBe(1);
    expect(queued.has(`sources-review:${botId}`)).toBe(true);
    expect(blobs.size).toBe(1);

    await system.artifact.deleteMany({ where: { botSource: { id: source.id } } });
    blobs.clear();
  });

  it("fails a damaged file with a reason and refuses unsupported types", async () => {
    const source = await upload("deck.pptx", "not a deck");
    await vi.waitFor(async () => expect(await statusOf(source.id)).toBe("failed"));
    expect(
      (await system.botSource.findUniqueOrThrow({ where: { id: source.id } })).error,
    ).toContain("could not be read");
    await expect(upload("run.exe", "x")).rejects.toThrow("Unsupported file type");
  });
});
