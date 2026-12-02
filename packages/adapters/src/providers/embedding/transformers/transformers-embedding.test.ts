import { beforeEach, describe, expect, it, vi } from "vitest";

const extractor = vi.hoisted(() =>
  vi.fn(async (texts: string[]) => ({
    // Row i is filled with i + 1, so each text's vector is recognizable.
    data: Float32Array.from({ length: texts.length * 384 }, (_, at) => Math.floor(at / 384) + 1),
    dispose: vi.fn(),
  })),
);
const pipeline = vi.hoisted(() => vi.fn(async () => extractor));
vi.mock("@huggingface/transformers", () => ({ pipeline }));

import { TransformersEmbeddingProvider } from "./transformers-embedding.js";

beforeEach(() => vi.clearAllMocks());

describe("TransformersEmbeddingProvider", () => {
  it("loads the model once on the CPU, cached under the given folder", async () => {
    const provider = new TransformersEmbeddingProvider({ cacheDir: "/data/models" });
    expect(pipeline).not.toHaveBeenCalled();
    await provider.embed(["a"], "passage");
    await provider.embed(["b"], "passage");
    expect(pipeline).toHaveBeenCalledTimes(1);
    expect(pipeline).toHaveBeenCalledWith(
      "feature-extraction",
      "Xenova/bge-small-en-v1.5",
      expect.objectContaining({ device: "cpu", dtype: "q8", cache_dir: "/data/models" }),
    );
  });

  it("embeds in batches, one normalized CLS vector per text in order", async () => {
    const provider = new TransformersEmbeddingProvider({ cacheDir: "/models" });
    const texts = Array.from({ length: 20 }, (_, i) => `passage ${i}`);
    const vectors = await provider.embed(texts, "passage");
    expect(extractor.mock.calls.map(([batch]) => batch.length)).toEqual([16, 4]);
    expect(extractor).toHaveBeenCalledWith(expect.any(Array), { pooling: "cls", normalize: true });
    expect(vectors.map((vector) => [vector.length, vector[0]])).toEqual(
      [...Array.from({ length: 16 }, (_, i) => i + 1), 1, 2, 3, 4].map((v) => [384, v]),
    );
  });

  it("gives a query the model's search instruction and cuts long text", async () => {
    const provider = new TransformersEmbeddingProvider({ cacheDir: "/models" });
    await provider.embed(["rate of change"], "query");
    await provider.embed(["x".repeat(5_000)], "passage");
    const [query, passage] = extractor.mock.calls.map(([batch]) => batch[0]);
    expect(query).toBe("Represent this sentence for searching relevant passages: rate of change");
    expect(passage).toHaveLength(provider.maxChars);
  });

  it("tries the load again after it failed", async () => {
    pipeline.mockRejectedValueOnce(new Error("offline"));
    const provider = new TransformersEmbeddingProvider({ cacheDir: "/models" });
    await expect(provider.embed(["a"], "query")).rejects.toThrow("offline");
    await expect(provider.embed(["a"], "query")).resolves.toHaveLength(1);
    expect(pipeline).toHaveBeenCalledTimes(2);
  });
});
