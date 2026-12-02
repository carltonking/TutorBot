import { describe, expect, it } from "vitest";
import { nearestRows } from "./source-embeddings.js";

describe("nearestRows", () => {
  const vectors = new Float32Array([1, 0, 0.6, 0.8, 0, 1, -1, 0, 0.8, 0.6]);

  it("ranks rows by cosine similarity and keeps the best few", () => {
    expect(nearestRows(vectors, 2, new Float32Array([1, 0]), 3)).toEqual([0, 4, 1]);
  });

  it("ranks only the rows kept", () => {
    expect(nearestRows(vectors, 2, new Float32Array([1, 0]), 2, (row) => row % 2 === 1)).toEqual([
      1, 3,
    ]);
  });
});
