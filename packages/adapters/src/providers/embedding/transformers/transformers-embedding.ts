import { availableParallelism } from "node:os";
import type { FeatureExtractionPipeline } from "@huggingface/transformers";
import type { TextEmbeddingProvider } from "@rakazo/adapter-kit";

/**
 * BGE small (English, v1.5): 384 dimensions and a 512-token window, which covers a whole source
 * chunk. Its 8-bit ONNX build is about 34 MB and runs on any CPU.
 */
const MODEL = "Xenova/bge-small-en-v1.5";
const DTYPE = "q8";
/** BGE reads a query with this instruction in front, and a passage as it is. */
const QUERY_INSTRUCTION = "Represent this sentence for searching relevant passages: ";
/** Texts per model call: larger batches gain little on a CPU and hold it longer. */
const BATCH = 16;
/** Most CPU threads one call uses, so embedding never takes the whole machine. */
const MAX_THREADS = 4;

export const TRANSFORMERS_EMBEDDING_MODEL = `${MODEL}:${DTYPE}`;

/**
 * Embeds text in this process with a small local model, so search by meaning needs no hosted
 * service or key. The library and model load on first use; model files download once into
 * `cacheDir` and are read from there afterwards.
 */
export class TransformersEmbeddingProvider implements TextEmbeddingProvider {
  readonly model = TRANSFORMERS_EMBEDDING_MODEL;
  readonly dimensions = 384;
  readonly maxChars = 2_000;
  private extractor: Promise<FeatureExtractionPipeline> | undefined;

  constructor(private readonly options: { cacheDir: string }) {}

  async embed(texts: readonly string[], kind: "query" | "passage"): Promise<Float32Array[]> {
    if (texts.length === 0) return [];
    const extractor = await this.load();
    const vectors: Float32Array[] = [];
    for (let start = 0; start < texts.length; start += BATCH) {
      const batch = texts
        .slice(start, start + BATCH)
        .map((text) => (kind === "query" ? QUERY_INSTRUCTION : "") + text.slice(0, this.maxChars));
      const output = await extractor(batch, { pooling: "cls", normalize: true });
      const data = output.data as Float32Array;
      for (let i = 0; i < batch.length; i++) {
        vectors.push(data.slice(i * this.dimensions, (i + 1) * this.dimensions));
      }
      output.dispose();
    }
    return vectors;
  }

  private async load(): Promise<FeatureExtractionPipeline> {
    this.extractor ??= (async () => {
      const { pipeline } = await import("@huggingface/transformers");
      const threads = Math.max(1, Math.min(MAX_THREADS, Math.floor(availableParallelism() / 2)));
      return pipeline("feature-extraction", MODEL, {
        device: "cpu",
        dtype: DTYPE,
        cache_dir: this.options.cacheDir,
        session_options: { intraOpNumThreads: threads, interOpNumThreads: 1 },
      });
    })();
    try {
      return await this.extractor;
    } catch (error) {
      // A failed download or load is tried again by the next call.
      this.extractor = undefined;
      throw error;
    }
  }
}
