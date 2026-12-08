import { beforeEach, describe, expect, it, vi } from "vitest";

const searchBotSources = vi.hoisted(() => vi.fn(async () => [] as unknown[]));
const readBotSourceChunks = vi.hoisted(() =>
  vi.fn(async () => ({ source: { id: "s1", name: "Week 1.pdf" }, chunks: [] as unknown[] })),
);
vi.mock("@rakazo/db", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@rakazo/db")>()),
  searchBotSources,
  readBotSourceChunks,
  hasReadyBotSource: async () => true,
}));

import { refusalCode } from "../turn/tool-refusal.js";
import { sourcesTools } from "./run-tools-sources.js";

function runWith(trigger: string, sourceEmbeddings?: { nearestChunks: () => Promise<string[]> }) {
  const ctx = {
    deps: { prisma: {}, sourceEmbeddings },
    bot: { id: "bot-1", spaceId: "space-1" },
    run: { trigger },
    state: {},
  };
  const call = (tool: "sources_search" | "sources_read", args: Record<string, unknown>) =>
    sourcesTools[tool]!(ctx as never, { args, finish: async (result: unknown) => result } as never);
  return { call };
}

beforeEach(() => vi.clearAllMocks());

describe("sources tools during a review of new files", () => {
  it("refuses sources_read without touching the documents", async () => {
    const result = await runWith("sources").call("sources_read", { source_id: "s1" });
    expect(result).toEqual({
      error: "During a review, work from the outlines; read passages when teaching.",
    });
    expect(refusalCode(result)).toBe("sources_review_read");
    expect(readBotSourceChunks).not.toHaveBeenCalled();
  });

  it("allows five searches, then refuses", async () => {
    const { call } = runWith("sources");
    for (let search = 0; search < 5; search += 1) {
      expect(await call("sources_search", { query: "atp" })).toMatchObject({ untrusted: true });
    }
    const sixth = await call("sources_search", { query: "atp" });
    expect(sixth).toMatchObject({ error: expect.stringContaining("Review search limit") });
    expect(refusalCode(sixth)).toBe("sources_review_search_limit");
    expect(searchBotSources).toHaveBeenCalledTimes(5);
  });

  it("leaves a teaching run unlimited", async () => {
    const { call } = runWith("user");
    for (let search = 0; search < 8; search += 1) {
      expect(await call("sources_search", { query: "atp" })).toMatchObject({ untrusted: true });
    }
    expect(await call("sources_read", { source_id: "s1" })).toMatchObject({ source: "Week 1.pdf" });
  });
});

describe("sources_search by meaning", () => {
  it("fuses the chunks nearest in meaning into the search", async () => {
    const nearestChunks = vi.fn(async () => ["c2", "c1"]);
    await runWith("user", { nearestChunks }).call("sources_search", {
      query: "how fast f changes",
      source_id: "s1",
    });
    expect(nearestChunks).toHaveBeenCalledWith(
      {},
      { spaceId: "space-1", botId: "bot-1" },
      "how fast f changes",
      "s1",
    );
    expect(searchBotSources).toHaveBeenCalledWith(
      {},
      { spaceId: "space-1", botId: "bot-1" },
      expect.objectContaining({ nearest: ["c2", "c1"] }),
    );
  });

  it("searches by keyword when the meaning search fails", async () => {
    const nearestChunks = vi.fn(async () => {
      throw new Error("model unavailable");
    });
    const result = await runWith("user", { nearestChunks }).call("sources_search", {
      query: "atp",
    });
    expect(result).toMatchObject({ untrusted: true });
    expect(searchBotSources).toHaveBeenCalledWith(
      {},
      { spaceId: "space-1", botId: "bot-1" },
      expect.objectContaining({ query: "atp", nearest: undefined }),
    );
  });
});

describe("reading a range of a course document", () => {
  it("continues a cut-off read within the range that was asked for", async () => {
    readBotSourceChunks.mockResolvedValueOnce({
      source: { id: "s1", name: "Week 1.pdf" },
      chunks: [{ chunk: 4, locator: "p. 3", text: "..." }],
      next: 7,
    } as never);
    const result = await runWith("user").call("sources_read", { source_id: "s1", from: 3, to: 5 });
    expect(result).toMatchObject({
      truncated: true,
      continueWith: { source_id: "s1", from_chunk: 7, to: 5 },
    });
  });
});
