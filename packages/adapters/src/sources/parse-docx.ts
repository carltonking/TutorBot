import { unzipXml } from "./parse-pptx.js";
import type { ParsedSource, TextSection } from "./source-chunking.js";
import { assertChunkLimit, chunkSections, SourceParseError } from "./source-chunking.js";
import { xmlParagraphs } from "./xml-text.js";

const HEADING_STYLE = /<w:pStyle w:val="(?:Heading\d?|Title|heading\s?\d)"/i;

/** Sections that start at each heading paragraph (a Heading or Title style). */
export function parseDocx(bytes: Uint8Array): ParsedSource {
  const files = unzipXml(bytes, (name) => name === "word/document.xml");
  const document = files["word/document.xml"];
  if (!document) throw new SourceParseError("This document has no text.");
  const xml = new TextDecoder().decode(document);
  const sections: TextSection[] = [{ heading: null, text: "" }];
  for (const paragraph of xml.match(/<w:p[ >][\s\S]*?<\/w:p>/g) ?? []) {
    const text = xmlParagraphs(paragraph, "w:p", "w:t").join("").trim();
    if (!text) continue;
    if (HEADING_STYLE.test(paragraph)) sections.push({ heading: text, text: "" });
    else {
      const current = sections[sections.length - 1]!;
      current.text = current.text ? `${current.text}\n${text}` : text;
    }
  }
  const chunks = chunkSections(sections);
  assertChunkLimit(chunks);
  return { chunks, pageCount: null, needsOcrPages: 0 };
}
