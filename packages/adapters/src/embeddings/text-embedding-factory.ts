import path from "node:path";
import type { TextEmbeddingProvider } from "@rakazo/adapter-kit";
import {
  TRANSFORMERS_EMBEDDING_MODEL,
  TransformersEmbeddingProvider,
} from "../providers/embedding/transformers/transformers-embedding.js";

/**
 * `local` (the default) embeds text on this machine with a small model downloaded once into
 * DATA_DIR; `off` leaves search by keyword only, for machines short on memory or CPU.
 */
function textEmbeddingKind(source: NodeJS.ProcessEnv): "local" | "off" {
  const kind = source.EMBEDDING_PROVIDER?.trim().toLowerCase() || "local";
  if (kind === "local" || kind === "off") return kind;
  throw new Error(`Unknown embedding provider "${kind}"`);
}

export function createTextEmbeddingProvider(
  dataDir: string,
  source: NodeJS.ProcessEnv = process.env,
): TextEmbeddingProvider | null {
  return textEmbeddingKind(source) === "local"
    ? new TransformersEmbeddingProvider({ cacheDir: path.resolve(dataDir, "models") })
    : null;
}

/** The model the configured provider embeds with, without loading it; null when off. */
export function configuredTextEmbeddingModel(
  source: NodeJS.ProcessEnv = process.env,
): string | null {
  return textEmbeddingKind(source) === "local" ? TRANSFORMERS_EMBEDDING_MODEL : null;
}
