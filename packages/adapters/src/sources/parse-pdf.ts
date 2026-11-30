import type { ParsedSource } from "./source-chunking.js";
import {
  assertChunkLimit,
  chunksFor,
  MIN_PAGE_TEXT_CHARS,
  SourceParseError,
} from "./source-chunking.js";

/** One chunk per page, split when long. Pages with no text layer are counted for OCR. */
export async function parsePdf(bytes: Uint8Array): Promise<ParsedSource> {
  const { extractText, getDocumentProxy } = await import("unpdf");
  let pages: string[];
  try {
    // pdf.js takes ownership of the buffer it is given.
    const pdf = await getDocumentProxy(new Uint8Array(bytes));
    pages = (await extractText(pdf, { mergePages: false })).text;
  } catch {
    throw new SourceParseError("This PDF could not be read. It may be damaged or protected.");
  }
  const chunks = pages.flatMap((text, index) => chunksFor(index + 1, `p. ${index + 1}`, text));
  const needsOcrPages = pages.filter(
    (text) => text.replace(/\s+/g, "").length < MIN_PAGE_TEXT_CHARS,
  ).length;
  assertChunkLimit(chunks);
  return { chunks, pageCount: pages.length, needsOcrPages };
}
