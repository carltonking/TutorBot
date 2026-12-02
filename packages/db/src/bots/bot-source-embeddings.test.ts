import { describe, expect, it } from "vitest";
import { decodeEmbedding, decodeEmbeddingInto, encodeEmbedding } from "./bot-source-embeddings.js";

describe("embedding encoding", () => {
  it("stores float32s little-endian and reads them back", () => {
    const vector = new Float32Array([1, -0.5, 0.25]);
    const bytes = encodeEmbedding(vector);
    expect([...bytes.subarray(0, 4)]).toEqual([0x00, 0x00, 0x80, 0x3f]);
    expect(decodeEmbedding(bytes, 3)).toEqual(vector);
  });

  it("decodes into a row of a shared matrix, even from an unaligned buffer", () => {
    const padded = new Uint8Array(13);
    padded.set(encodeEmbedding(new Float32Array([0.5, 2, -1])), 1);
    const matrix = new Float32Array(6);
    expect(decodeEmbeddingInto(padded.subarray(1), 3, matrix, 3)).toBe(true);
    expect([...matrix]).toEqual([0, 0, 0, 0.5, 2, -1]);
  });

  it("refuses a stored vector of another size", () => {
    expect(decodeEmbedding(encodeEmbedding(new Float32Array(4)), 3)).toBeNull();
  });
});
