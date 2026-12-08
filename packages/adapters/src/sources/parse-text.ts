import type { ParsedSource, TextSection } from "./source-chunking.js";
import { assertChunkLimit, chunkPlainText, chunkSections } from "./source-chunking.js";

const MARKDOWN_HEADING = /^#{1,6}\s+(.+?)\s*#*\s*$/;

/**
 * The file's text. Most files are UTF-8, but Windows Notepad ("Unicode") and Excel ("Unicode
 * Text") save UTF-16, which starts with a byte order mark: read as UTF-8 it would be noise.
 */
export function decodeText(bytes: Uint8Array): string {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder("utf-16le").decode(bytes);
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder("utf-16be").decode(bytes);
  return new TextDecoder().decode(bytes);
}

/** Plain text, Markdown or CSV: sections at Markdown headings, else windows of about 1,500 characters. */
export function parseText(bytes: Uint8Array): ParsedSource {
  const text = decodeText(bytes);
  const sections: TextSection[] = [{ heading: null, text: "" }];
  let inFence = false;
  for (const line of text.split(/\r?\n/)) {
    if (line.trimStart().startsWith("```")) inFence = !inFence;
    const heading = inFence ? null : MARKDOWN_HEADING.exec(line)?.[1];
    if (heading) sections.push({ heading, text: "" });
    else {
      const current = sections[sections.length - 1]!;
      current.text += `${line}\n`;
    }
  }
  const chunks = sections.length > 1 ? chunkSections(sections) : chunkPlainText(text);
  assertChunkLimit(chunks);
  return { chunks, pageCount: null, needsOcrPages: 0 };
}
