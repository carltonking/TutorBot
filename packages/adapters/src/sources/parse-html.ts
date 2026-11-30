import type { ParsedSource, TextSection } from "./source-chunking.js";
import { assertChunkLimit, chunkPlainText, chunkSections } from "./source-chunking.js";

const HEADINGS = "h1,h2,h3,h4,h5,h6";
const BLOCKS = `${HEADINGS},p,li,pre,td,th,blockquote,figcaption,dt,dd`;

/** Sections that start at each heading; scripts and styles are dropped and never run. */
export async function parseHtml(bytes: Uint8Array): Promise<ParsedSource> {
  const { JSDOM } = await import("jsdom");
  const { document } = new JSDOM(new TextDecoder().decode(bytes)).window;
  for (const element of document.querySelectorAll("script,style,noscript,template"))
    element.remove();
  const sections: TextSection[] = [{ heading: null, text: "" }];
  for (const element of document.querySelectorAll(BLOCKS)) {
    const text = element.textContent?.replace(/\s+/g, " ").trim();
    if (!text) continue;
    if (element.matches(HEADINGS)) sections.push({ heading: text, text: "" });
    // A block that holds other blocks is read through them.
    else if (!element.querySelector(BLOCKS)) {
      const current = sections[sections.length - 1]!;
      current.text = current.text ? `${current.text}\n${text}` : text;
    }
  }
  const chunks =
    sections.length > 1 || sections[0]?.text
      ? chunkSections(sections)
      : chunkPlainText(document.body?.textContent ?? "");
  assertChunkLimit(chunks);
  return { chunks, pageCount: null, needsOcrPages: 0 };
}
