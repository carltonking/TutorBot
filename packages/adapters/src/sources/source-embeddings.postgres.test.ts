import { randomUUID } from "node:crypto";
import type { TextEmbeddingProvider } from "@rakazo/adapter-kit";
import type { PrismaClient } from "@rakazo/db";
import {
  asSystem,
  createDb,
  provisionMessagingIdentity,
  runAsSystem,
  runAsTenant,
} from "@rakazo/db";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { SourceEmbeddings } from "./source-embeddings.js";

/** Meaning by topic: change, area, or anything else; a slope is mostly change. */
function topicVector(text: string): Float32Array {
  const lower = text.toLowerCase();
  if (/slope/.test(lower)) return new Float32Array([0.8, 0, 0.6]);
  if (/chang|fast|deriv/.test(lower)) return new Float32Array([1, 0, 0]);
  if (/area|integral/.test(lower)) return new Float32Array([0, 1, 0]);
  return new Float32Array([0, 0, 1]);
}

const url = process.env.DATABASE_URL;
const describePostgres = process.env.VERIFY_DATABASE === "1" && url ? describe : describe.skip;
describePostgres("source embeddings (PostgreSQL)", () => {
  let db: ReturnType<typeof createDb>;
  let system: PrismaClient;
  let identity: { userId: string; spaceId: string; botId: string };
  let sourceId: string;
  const address = `source-embeddings-${randomUUID()}@rakazo.test`;
  const embed = vi.fn(async (texts: readonly string[]) => texts.map(topicVector));
  const provider: TextEmbeddingProvider = { model: "topics", dimensions: 3, maxChars: 200, embed };
  const scope = () => ({ spaceId: identity.spaceId, botId: identity.botId });
  const nearest = (embeddings: SourceEmbeddings, query: string) =>
    runAsTenant(identity, () => embeddings.nearestChunks(db.prisma, scope(), query));
  const addChunk = (ordinal: number, text: string) =>
    system.botSourceChunk.create({
      data: {
        ...scope(),
        sourceId,
        ordinal,
        position: ordinal + 1,
        locator: `p. ${ordinal + 1}`,
        text,
      },
    });

  beforeAll(async () => {
    db = createDb(url!);
    system = asSystem(db.prisma);
    identity = await runAsSystem("source embeddings fixture", () =>
      provisionMessagingIdentity(db.prisma, { provider: "email", address }),
    );
    const artifact = await system.artifact.create({
      data: {
        ...scope(),
        userId: identity.userId,
        name: "Calculus.pdf",
        mimeType: "application/pdf",
        size: 1,
        hash: address,
        storageKey: `key-${address}`,
        standalone: true,
      },
    });
    sourceId = (
      await system.botSource.create({
        data: {
          ...scope(),
          artifactId: artifact.id,
          name: "Calculus.pdf",
          kind: "pdf",
          status: "ready",
        },
      })
    ).id;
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

  it("embeds chunks with their place, then ranks them by meaning, never before they have vectors", async () => {
    const area = await addChunk(0, "The integral gives the area under a curve.");
    const derivative = await addChunk(1, "The derivative measures how fast f changes.");
    expect(await nearest(new SourceEmbeddings(provider), "rate of change")).toEqual([]);
    expect(embed).not.toHaveBeenCalled();

    const embeddings = new SourceEmbeddings(provider);
    expect(await embeddings.embedNext(db.prisma, sourceId)).toBeNull();
    expect(embed).toHaveBeenCalledWith(
      [
        "Calculus.pdf (p. 1)\nThe integral gives the area under a curve.",
        "Calculus.pdf (p. 2)\nThe derivative measures how fast f changes.",
      ],
      "passage",
    );
    expect(await nearest(embeddings, "rate of change")).toEqual([derivative.id, area.id]);

    // A chunk embedded after the bot's vectors were cached is found by the next search.
    const slope = await addChunk(2, "The slope of a line.");
    await embeddings.embedNext(db.prisma, sourceId);
    expect(await nearest(embeddings, "rate of change")).toEqual([derivative.id, slope.id, area.id]);
  });
});
