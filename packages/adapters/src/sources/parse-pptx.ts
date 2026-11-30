import { unzipSync } from "fflate";
import type { ParsedSource } from "./source-chunking.js";
import { assertChunkLimit, chunksFor, SourceParseError } from "./source-chunking.js";
import { xmlParagraphs } from "./xml-text.js";

/** Entries larger than this are skipped, so a crafted archive cannot expand without bound. */
export const MAX_XML_ENTRY_BYTES = 32 * 1024 * 1024;

const SLIDE = /^ppt\/slides\/slide(\d+)\.xml$/;
const NOTES = /^ppt\/notesSlides\/notesSlide\d+\.xml$/;
const SLIDE_RELS = /^ppt\/slides\/_rels\/slide(\d+)\.xml\.rels$/;
const PRESENTATION_FILES = new Set(["ppt/presentation.xml", "ppt/_rels/presentation.xml.rels"]);

export function unzipXml(bytes: Uint8Array, wanted: (name: string) => boolean) {
  try {
    return unzipSync(bytes, {
      filter: (file) => wanted(file.name) && file.originalSize <= MAX_XML_ENTRY_BYTES,
    });
  } catch {
    throw new SourceParseError("This file could not be read. It may be damaged or protected.");
  }
}

const decoder = new TextDecoder();

/** Slide text without the slide-number and date fields PowerPoint puts in every slide. */
function slideText(xml: string): string {
  return xmlParagraphs(xml.replace(/<a:fld\b[\s\S]*?<\/a:fld>/g, ""), "a:p", "a:t")
    .filter((line) => line.trim())
    .join("\n");
}

/** Slide file numbers in the order the deck shows them; file numbers alone when it does not say. */
function slideOrder(files: Record<string, Uint8Array>, fileNumbers: number[]): number[] {
  const text = (name: string) => (files[name] ? decoder.decode(files[name]) : "");
  const targets = new Map(
    [...text("ppt/_rels/presentation.xml.rels").matchAll(/<Relationship\b[^>]*>/g)].flatMap(
      ([tag]) => {
        const id = /\bId="([^"]+)"/.exec(tag)?.[1];
        const number = /\bTarget="(?:\/ppt\/)?slides\/slide(\d+)\.xml"/.exec(tag)?.[1];
        return id && number ? [[id, Number(number)] as const] : [];
      },
    ),
  );
  const shown = [...text("ppt/presentation.xml").matchAll(/<p:sldId\b[^>]*\br:id="([^"]+)"/g)]
    .map(([, id]) => targets.get(id!))
    .filter((number): number is number => number !== undefined && fileNumbers.includes(number));
  return shown.length === fileNumbers.length ? shown : fileNumbers;
}

/** One chunk per slide: its text, then its speaker notes. */
export function parsePptx(bytes: Uint8Array): ParsedSource {
  const files = unzipXml(
    bytes,
    (name) =>
      SLIDE.test(name) || NOTES.test(name) || SLIDE_RELS.test(name) || PRESENTATION_FILES.has(name),
  );
  const fileNumbers = Object.keys(files)
    .flatMap((name) => SLIDE.exec(name)?.[1] ?? [])
    .map(Number)
    .sort((a, b) => a - b);
  const slideNumbers = slideOrder(files, fileNumbers);
  if (slideNumbers.length === 0) throw new SourceParseError("This deck has no slides.");
  const chunks = slideNumbers.flatMap((number, index) => {
    const text = slideText(decoder.decode(files[`ppt/slides/slide${number}.xml`]));
    const notesTarget = decoder
      .decode(files[`ppt/slides/_rels/slide${number}.xml.rels`] ?? new Uint8Array())
      .match(/Target="\.\.\/notesSlides\/(notesSlide\d+\.xml)"/)?.[1];
    const notesFile = notesTarget ? files[`ppt/notesSlides/${notesTarget}`] : undefined;
    const notes = notesFile ? slideText(decoder.decode(notesFile)) : "";
    return chunksFor(index + 1, `slide ${index + 1}`, notes ? `${text}\n\nNotes: ${notes}` : text);
  });
  assertChunkLimit(chunks);
  return { chunks, pageCount: slideNumbers.length, needsOcrPages: 0 };
}
