import type { ParsedSource, TextSection } from "./source-chunking.js";
import { assertChunkLimit, chunkPlainText, chunkSections } from "./source-chunking.js";

const HEADINGS = "h1,h2,h3,h4,h5,h6";
/** Elements that sit inside a line of text; every other element starts a new line. */
const INLINE = new Set([
  "a",
  "abbr",
  "b",
  "bdi",
  "bdo",
  "cite",
  "code",
  "data",
  "dfn",
  "em",
  "font",
  "i",
  "kbd",
  "label",
  "mark",
  "q",
  "s",
  "samp",
  "small",
  "span",
  "strong",
  "sub",
  "sup",
  "time",
  "u",
  "var",
]);

/** The closest ancestor that starts its own line, so text in one paragraph stays on one line. */
function lineOf(element: Element): Element {
  let current = element;
  while (INLINE.has(current.localName) && current.parentElement) current = current.parentElement;
  return current;
}

/**
 * Sections that start at each heading; scripts and styles are dropped and never run.
 *
 * Every piece of text on the page is read in order, wherever it sits: in a paragraph, a list,
 * a table cell, a plain `<div>` or straight in the body. (Reading only paragraphs and list
 * items lost the text of pages that keep it in divs, as many saved course pages do.)
 */
export async function parseHtml(bytes: Uint8Array): Promise<ParsedSource> {
  const { JSDOM } = await import("jsdom");
  const { window } = new JSDOM(new TextDecoder().decode(bytes));
  const { document } = window;
  for (const element of document.querySelectorAll("script,style,noscript,template"))
    element.remove();
  const sections: TextSection[] = [{ heading: null, text: "" }];
  // A walk over the text alone, not a recursive one, so a deeply nested page can't overflow the stack.
  const walker = document.createTreeWalker(document.body ?? document, window.NodeFilter.SHOW_TEXT);
  let heading: Element | null = null;
  let line: Element | null = null;
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const parent = node.parentElement;
    if (!parent) continue;
    const inHeading = parent.closest(HEADINGS);
    if (inHeading) {
      // A heading's text is read once, as a whole, when its first piece of text is reached.
      if (inHeading !== heading) {
        heading = inHeading;
        const title = inHeading.textContent?.replace(/\s+/g, " ").trim();
        if (title) sections.push({ heading: title, text: "" });
      }
      continue;
    }
    const current = sections[sections.length - 1]!;
    const block = lineOf(parent);
    // A new block, or a <br> just before this text, starts a new line.
    if (block !== line || node.previousSibling?.nodeName === "BR") current.text += "\n";
    line = block;
    const value = node.nodeValue ?? "";
    current.text += parent.closest("pre") ? value : value.replace(/\s+/g, " ");
  }
  const chunks =
    sections.length > 1 || sections[0]?.text.trim()
      ? chunkSections(sections)
      : chunkPlainText(document.body?.textContent ?? "");
  assertChunkLimit(chunks);
  return { chunks, pageCount: null, needsOcrPages: 0 };
}
