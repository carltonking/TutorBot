import type { BotSourceKind } from "@rakazo/contracts";
import { parseDocx } from "./parse-docx.js";
import { parseHtml } from "./parse-html.js";
import { parsePdf } from "./parse-pdf.js";
import { parsePptx } from "./parse-pptx.js";
import { parseText } from "./parse-text.js";
import type { ParsedSource } from "./source-chunking.js";

/** Turns a stored file into located text chunks. Images are not read yet: they need OCR. */
export async function parseSource(kind: BotSourceKind, bytes: Uint8Array): Promise<ParsedSource> {
  switch (kind) {
    case "pdf":
      return parsePdf(bytes);
    case "pptx":
      return parsePptx(bytes);
    case "docx":
      return parseDocx(bytes);
    case "html":
      return parseHtml(bytes);
    case "text":
      return parseText(bytes);
    case "image":
      return { chunks: [], pageCount: 1, needsOcrPages: 1 };
  }
}
