import type { ArtifactStore, JobPublisher } from "@rakazo/adapter-kit";
import type { Actor } from "@rakazo/contracts";
import { deferred } from "@rakazo/core/test-async";
import type { PrismaClient } from "@rakazo/db";
import { asSystem, createDb, runAsTenant, searchBotSources } from "@rakazo/db";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { listSources, removeSource, uploadSource } from "./sources.js";

const databaseUrl = process.env.DATABASE_URL;
const describePostgres = process.env.VERIFY_DATABASE && databaseUrl ? describe : describe.skip;

describePostgres("bot sources under stress (PostgreSQL)", () => {
  const suffix = `stress-${process.pid}-${Date.now()}`;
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
  /** When set, reading a stored file waits until the test lets it go, as a slow parse would. */
  let held: ReturnType<typeof deferred<void>> | undefined;
  const artifacts = {
    async put({ bytes }: { bytes: Uint8Array }) {
      const id = `blob-${crypto.randomUUID()}`;
      blobs.set(id, bytes);
      return { id, hash: id };
    },
    async get(id: string) {
      await held?.promise;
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
  const deps = () => ({ prisma, artifacts, jobs, maxSourceUploadSizeBytes: 8 * 1024 * 1024 });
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

  it("removing a file while it is being read leaves no source, text or stored file behind", async () => {
    held = deferred<void>();
    const source = await upload("Slow.md", "# Topic\nText that takes a while to read.");
    await runAsTenant(actor, () => removeSource(deps(), actor, { botId, sourceId: source.id }));
    held.resolve();
    held = undefined;
    await vi.waitFor(() => expect(queued.has(`source-parse:${source.id}`)).toBe(false));
    expect(await system.botSource.count({ where: { id: source.id } })).toBe(0);
    expect(await system.botSourceChunk.count({ where: { sourceId: source.id } })).toBe(0);
    expect(queued.has(`sources-embed:${source.id}`)).toBe(false);
    expect(blobs.size).toBe(0);
  });

  it("takes many uploads at once, with duplicate, unicode and right-to-left names", async () => {
    const names = [
      "Week 1.md",
      "Week 1.md",
      "Week  1.md",
      "مقدمة.md",
      "\u200Fשיעור.md",
      "数学 › 微积分.md",
      "😀 emoji.md",
      "a/b\\c.md",
    ];
    const uploads = await Promise.all(
      names.flatMap((name, i) => [0, 1].map((n) => upload(name, `# Part ${i}-${n}\nBody ${i}.`))),
    );
    expect(new Set(uploads.map((source) => source.id)).size).toBe(names.length * 2);
    for (const source of uploads) {
      await vi.waitFor(async () => expect(await statusOf(source.id)).toBe("ready"));
    }
    const listed = await runAsTenant(actor, () => listSources(deps(), actor, botId));
    expect(listed.map((source) => source.name).sort()).toEqual(
      [
        "Week 1.md",
        "Week 1.md",
        "Week 1.md",
        "مقدمة.md",
        "שיעור.md",
        "数学 › 微积分.md",
        "😀 emoji.md",
        "a b c.md",
      ]
        .flatMap((name) => [name, name])
        .sort(),
    );
    for (const source of uploads) {
      await runAsTenant(actor, () => removeSource(deps(), actor, { botId, sourceId: source.id }));
    }
    expect(await system.botSource.count({ where: { botId } })).toBe(0);
  });

  it("refuses an empty file at upload, before anything is stored", async () => {
    // Intended: a 0-byte file is turned down up front instead of becoming a failed source.
    await expect(upload("empty.txt", "")).rejects.toThrow("empty");
    expect(await system.botSource.count({ where: { botId } })).toBe(0);
    expect(blobs.size).toBe(0);
  });

  it("saves a file of exactly the chunk limit and searches it", async () => {
    const sections = Array.from({ length: 5_000 }, (_, i) => `# Section ${i}\nFact number ${i}.`);
    sections[4_321] = "# Section 4321\nThe mitochondrion makes ATP.";
    const source = await upload("Big.md", sections.join("\n"));
    await vi.waitFor(async () => expect(await statusOf(source.id)).toBe("ready"), {
      timeout: 60_000,
    });
    expect(await system.botSourceChunk.count({ where: { sourceId: source.id } })).toBe(5_000);
    const hits = await runAsTenant(actor, () =>
      searchBotSources(prisma, { spaceId, botId }, { query: "mitochondrion ATP", limit: 3 }),
    );
    expect(hits[0]).toMatchObject({ locator: "Section 4321", chunk: 4_322 });
    await runAsTenant(actor, () => removeSource(deps(), actor, { botId, sourceId: source.id }));
  });

  it("answers hostile or odd search text without an error", async () => {
    const source = await upload("Notes.md", "# Rates\nThe rate is 5% & falls (slowly) | fast.");
    await vi.waitFor(async () => expect(await statusOf(source.id)).toBe("ready"));
    for (const query of [
      "'; DROP TABLE bot_sources; --",
      "!!! ::: *** ???",
      "a & b | c ! (d)",
      "rate:* <-> falls",
      "∫∑√",
      "",
      "   ",
      "x".repeat(10_000),
      "\u0000rate",
      "rate ".repeat(500),
    ]) {
      await expect(
        runAsTenant(actor, () => searchBotSources(prisma, { spaceId, botId }, { query, limit: 5 })),
      ).resolves.toBeInstanceOf(Array);
    }
    await runAsTenant(actor, () => removeSource(deps(), actor, { botId, sourceId: source.id }));
  });

  it("refuses removing the same file twice, or a file of another bot", async () => {
    const source = await upload("Once.md", "# Once\nOnly once.");
    await vi.waitFor(async () => expect(await statusOf(source.id)).toBe("ready"));
    const other = await system.bot.create({
      data: { spaceId, userId, name: "Other", color: "red" },
    });
    await expect(
      runAsTenant(actor, () =>
        removeSource(deps(), actor, { botId: other.id, sourceId: source.id }),
      ),
    ).rejects.toThrow();
    await runAsTenant(actor, () => removeSource(deps(), actor, { botId, sourceId: source.id }));
    await expect(
      runAsTenant(actor, () => removeSource(deps(), actor, { botId, sourceId: source.id })),
    ).rejects.toThrow();
  });
});
