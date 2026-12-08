/** A piece of a source with the place it came from. Pieces of one long page share a position. */
export interface SourceChunk {
  /** Page or slide number, or the number of the section or part, counted from 1. */
  position: number;
  /** Where a reader finds it, such as "p. 12", "slide 4" or a heading. */
  locator: string;
  text: string;
}

/** The text a source yields, with the pages that had none. */
export interface ParsedSource {
  chunks: SourceChunk[];
  /** Pages of a PDF or slides of a deck; null for other kinds. */
  pageCount: number | null;
  needsOcrPages: number;
}

/** Raised for a file that cannot be turned into text; the message is shown to its owner. */
export class SourceParseError extends Error {}

export const MAX_SOURCE_CHUNKS = 5_000;
/** A page, slide or section longer than this splits on paragraph boundaries. */
const SPLIT_OVER_CHARS = 2_500;
/** A plain text file without headings is cut into windows about this long. */
const WINDOW_CHARS = 1_500;
const LOCATOR_MAX_CHARS = 80;
/** A page with fewer letters than this has no usable text layer. */
export const MIN_PAGE_TEXT_CHARS = 20;

export function cleanText(text: string): string {
  return text
    .replaceAll("\u0000", "")
    .replace(/[^\S\n]+/g, " ")
    .replace(/ ?\n ?/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export function headingLocator(heading: string): string {
  const flat = heading.replace(/\s+/g, " ").trim();
  return flat.length > LOCATOR_MAX_CHARS ? `${flat.slice(0, LOCATOR_MAX_CHARS - 1)}…` : flat;
}

function cutAt(text: string, max: number): number {
  const window = text.slice(0, max);
  const sentence = Math.max(window.lastIndexOf(". "), window.lastIndexOf("\n"));
  if (sentence > max / 2) return sentence + 1;
  const space = window.lastIndexOf(" ");
  if (space > max / 2) return space;
  // No break to cut at (Chinese, Japanese, a long formula): cut at the width, but never between
  // the two halves of an emoji or other character stored as a surrogate pair, which would
  // leave a broken character at the end of one chunk and the start of the next.
  const code = text.charCodeAt(max - 1);
  return code >= 0xd800 && code <= 0xdbff ? max - 1 : max;
}

/** Splits text over `max` characters on paragraph, then line, then sentence or word boundaries. */
export function splitLongText(text: string, max = SPLIT_OVER_CHARS): string[] {
  if (text.length <= max) return [text];
  const pieces: string[] = [];
  let current = "";
  const push = () => {
    if (current.trim()) pieces.push(current.trim());
    current = "";
  };
  for (const paragraph of text.split(/\n\s*\n|\n/)) {
    let rest = paragraph;
    while (rest.length > max) {
      push();
      const cut = cutAt(rest, max);
      pieces.push(rest.slice(0, cut).trim());
      rest = rest.slice(cut).trim();
    }
    if (current && current.length + rest.length + 2 > max) push();
    current = current ? `${current}\n\n${rest}` : rest;
  }
  push();
  return pieces.filter(Boolean);
}

/** One position (page, slide or section): its text as one chunk, or several when it is long. */
export function chunksFor(position: number, locator: string, text: string): SourceChunk[] {
  const cleaned = cleanText(text);
  if (!cleaned) return [];
  return splitLongText(cleaned).map((piece) => ({ position, locator, text: piece }));
}

export interface TextSection {
  heading: string | null;
  text: string;
}

/** Chunks for sections that start at a heading; sections without one are numbered parts. */
export function chunkSections(sections: readonly TextSection[]): SourceChunk[] {
  const chunks: SourceChunk[] = [];
  let position = 0;
  for (const section of sections) {
    const body = cleanText(section.text);
    const text = section.heading ? `${section.heading}\n${body}` : body;
    if (!cleanText(text)) continue;
    position += 1;
    const locator = section.heading ? headingLocator(section.heading) : `part ${position}`;
    chunks.push(...chunksFor(position, locator, text));
  }
  return chunks;
}

/** Text with no headings, cut into windows on paragraph boundaries. */
export function chunkPlainText(text: string): SourceChunk[] {
  const sections: TextSection[] = [];
  for (const piece of splitLongText(cleanText(text), WINDOW_CHARS)) {
    sections.push({ heading: null, text: piece });
  }
  return chunkSections(sections);
}

export function assertChunkLimit(chunks: readonly SourceChunk[]): void {
  if (chunks.length > MAX_SOURCE_CHUNKS) {
    throw new SourceParseError(
      `Too long to index: more than ${MAX_SOURCE_CHUNKS} sections. Split the file and upload the parts.`,
    );
  }
}
