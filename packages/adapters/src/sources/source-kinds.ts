import type { BotSourceKind } from "@rakazo/contracts";

const EXTENSION_KINDS: Record<string, BotSourceKind> = {
  pdf: "pdf",
  pptx: "pptx",
  docx: "docx",
  html: "html",
  htm: "html",
  txt: "text",
  md: "text",
  markdown: "text",
  csv: "text",
  tsv: "text",
  png: "image",
  jpg: "image",
  jpeg: "image",
  webp: "image",
  gif: "image",
};

const MIME_KINDS: Record<string, BotSourceKind> = {
  "application/pdf": "pdf",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation": "pptx",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": "docx",
  "text/html": "html",
  "text/plain": "text",
  "text/markdown": "text",
  "text/csv": "text",
  "application/csv": "text",
  "image/png": "image",
  "image/jpeg": "image",
  "image/webp": "image",
  "image/gif": "image",
};

/** The file's kind from its extension, else its declared type; null when it is not a source type. */
export function sourceKind(name: string, mimeType: string): BotSourceKind | null {
  const extension = name.split(".").pop()?.toLowerCase() ?? "";
  const baseType = mimeType.split(";")[0]?.trim().toLowerCase() ?? "";
  return EXTENSION_KINDS[extension] ?? MIME_KINDS[baseType] ?? null;
}

/** A display name with no path separators or control characters. */
export function sanitizeSourceName(name: string): string {
  return (
    name
      .replace(/[\p{Cc}/\\]+/gu, " ")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 255) || "Untitled"
  );
}

const TEXT_MIME_TYPES: Record<string, string> = {
  md: "text/markdown",
  markdown: "text/markdown",
  csv: "text/csv",
  tsv: "text/tab-separated-values",
};
const IMAGE_MIME_TYPES: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
  gif: "image/gif",
};
const FIXED_MIME_TYPES: Partial<Record<BotSourceKind, string>> = {
  pdf: "application/pdf",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  html: "text/html",
};

/** The type the stored file carries, from its kind and extension rather than the client's claim. */
export function sourceMimeType(name: string, kind: BotSourceKind): string {
  const extension = name.split(".").pop()?.toLowerCase() ?? "";
  if (kind === "text") return TEXT_MIME_TYPES[extension] ?? "text/plain";
  if (kind === "image") return IMAGE_MIME_TYPES[extension] ?? "image/png";
  return FIXED_MIME_TYPES[kind]!;
}
