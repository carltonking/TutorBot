/**
 * Stress and edge-case tests for reading course files into chunks. Every fixture is built here
 * from scratch (tiny hand-written PDFs, zipped XML, generated text), never from real course files.
 */
import { strToU8, zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { parseSource } from "./parse-source.js";
import type { ParsedSource } from "./source-chunking.js";
import { chunkPlainText, MAX_SOURCE_CHUNKS, SourceParseError } from "./source-chunking.js";

const text = (value: string) => strToU8(value);

/** True when a string holds half of an emoji (or other surrogate pair) without the other half. */
function hasLoneSurrogate(value: string): boolean {
  return /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/.test(value);
}

/** A PDF with one line of text per page; an empty string makes a page with no text layer. */
function minimalPdf(pages: string[], extraTrailer = ""): Uint8Array {
  const objects: string[] = [];
  const pageIds = pages.map((_, i) => 4 + i * 2);
  objects[1] = "<< /Type /Catalog /Pages 2 0 R >>";
  objects[2] = `<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(" ")}] /Count ${pages.length} >>`;
  objects[3] = "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>";
  pages.forEach((line, i) => {
    const stream = line ? `BT /F1 12 Tf 20 100 Td (${line}) Tj ET` : "";
    objects[4 + i * 2] =
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 200] /Resources << /Font << /F1 3 0 R >> >> /Contents ${5 + i * 2} 0 R >>`;
    objects[5 + i * 2] = `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`;
  });
  let body = "%PDF-1.4\n";
  for (let id = 1; id < objects.length; id++) body += `${id} 0 obj\n${objects[id]}\nendobj\n`;
  return strToU8(`${body}trailer\n<< /Root 1 0 R /Size ${objects.length}${extraTrailer} >>\n%%EOF`);
}

describe("source parsing under stress", () => {
  it("refuses a 0-byte file of every packaged kind with a readable reason, and reads 0-byte text as no text", async () => {
    const empty = new Uint8Array();
    for (const kind of ["pdf", "pptx", "docx"] as const) {
      await expect(parseSource(kind, empty)).rejects.toBeInstanceOf(SourceParseError);
    }
    // Empty text and HTML parse to no chunks; saving that marks the source "No text was found".
    expect((await parseSource("text", empty)).chunks).toEqual([]);
    expect((await parseSource("html", empty)).chunks).toEqual([]);
  });

  it("refuses corrupt and truncated PDFs instead of hanging or crashing", async () => {
    const good = minimalPdf(["Mitochondria are the powerhouse of the cell."]);
    const corrupt: Uint8Array[] = [
      text("%PDF-1.7\nthis is not really a pdf"),
      crypto.getRandomValues(new Uint8Array(4096)),
      good.slice(0, 20),
    ];
    for (const bytes of corrupt) {
      const outcome: ParsedSource | unknown = await parseSource("pdf", bytes).catch(
        (error: unknown) => error,
      );
      // Either refused with a message for the student, or read as a file with no text.
      if (outcome instanceof Error) expect(outcome).toBeInstanceOf(SourceParseError);
      else expect((outcome as ParsedSource).chunks).toEqual([]);
    }
  });

  it("refuses a password-protected PDF with the protected-file message", async () => {
    // A standard security handler whose owner and user keys match no password, empty included.
    const key = "<" + "ab".repeat(32) + ">";
    const encrypted = minimalPdf(
      ["Secret notes"],
      ` /Encrypt << /Filter /Standard /V 1 /R 2 /O ${key} /U ${key} /P -44 /Length 40 >> /ID [<00112233445566778899aabbccddeeff> <00112233445566778899aabbccddeeff>]`,
    );
    await expect(parseSource("pdf", encrypted)).rejects.toThrow(/damaged or protected/);
  });

  it("counts every page of an image-only PDF for OCR and yields no chunks", async () => {
    const parsed = await parseSource("pdf", minimalPdf(["", "", ""]));
    expect(parsed).toEqual({ chunks: [], pageCount: 3, needsOcrPages: 3 });
  });

  it("reads a 400-page PDF page by page, locating each chunk on its page", async () => {
    const pages = Array.from(
      { length: 400 },
      (_, i) => `Page ${i + 1} covers topic number ${i + 1}`,
    );
    const parsed = await parseSource("pdf", minimalPdf(pages));
    expect(parsed.pageCount).toBe(400);
    expect(parsed.needsOcrPages).toBe(0);
    expect(parsed.chunks).toHaveLength(400);
    expect(parsed.chunks[399]).toMatchObject({ position: 400, locator: "p. 400" });
  });

  it("accepts exactly the chunk limit and refuses one more", async () => {
    const sections = (count: number) =>
      Array.from({ length: count }, (_, i) => `# Section ${i}\nBody ${i}`).join("\n");
    expect((await parseSource("text", text(sections(MAX_SOURCE_CHUNKS)))).chunks).toHaveLength(
      MAX_SOURCE_CHUNKS,
    );
    await expect(parseSource("text", text(sections(MAX_SOURCE_CHUNKS + 1)))).rejects.toThrow(
      "Too long to index",
    );
  });

  it("never cuts an emoji or other character outside the basic plane in half at a chunk edge", () => {
    // Text with no spaces (as in Chinese, Japanese or a long formula) is cut at a fixed width;
    // an odd-length prefix puts each cut point between the two halves of an emoji.
    for (const prefix of ["", "a", "abc"]) {
      const chunks = chunkPlainText(prefix + "😀𝑥𝔸".repeat(2_000));
      expect(chunks.length).toBeGreaterThan(1);
      for (const chunk of chunks) expect(hasLoneSurrogate(chunk.text)).toBe(false);
      // Nothing is lost or doubled by the cutting.
      expect(chunks.map((chunk) => chunk.text).join("")).toBe(prefix + "😀𝑥𝔸".repeat(2_000));
    }
  });

  it("reads right-to-left and mixed-script text unchanged", async () => {
    const parsed = await parseSource("text", text("# مقدمة\nالخلية هي وحدة الحياة\n# שלום\nעולם"));
    expect(parsed.chunks.map((chunk) => chunk.locator)).toEqual(["مقدمة", "שלום"]);
    expect(parsed.chunks[0]?.text).toContain("الخلية هي وحدة الحياة");
  });

  it("reads a UTF-16 text file (as Windows Notepad and Excel save them) as text, not noise", async () => {
    const content = "Résumé of week 1: énergie, naïve Bayes, 微积分";
    const le = new Uint8Array(2 + content.length * 2);
    le.set([0xff, 0xfe]);
    for (let i = 0; i < content.length; i++) {
      const code = content.charCodeAt(i);
      le[2 + i * 2] = code & 0xff;
      le[3 + i * 2] = code >> 8;
    }
    const be = new Uint8Array(le.length);
    be.set([0xfe, 0xff]);
    for (let i = 2; i < le.length; i += 2) {
      be[i] = le[i + 1]!;
      be[i + 1] = le[i]!;
    }
    for (const bytes of [le, be]) {
      const parsed = await parseSource("text", bytes);
      expect(parsed.chunks.map((chunk) => chunk.text).join("\n")).toBe(content);
    }
  });

  it("keeps HTML text that sits in divs and spans, not only in paragraphs, under its heading", async () => {
    // Pages saved from a learning platform often hold their text in plain divs.
    const html = await parseSource(
      "html",
      text(
        "<body><div>Course overview: read chapter 1.</div><h1>Week 1</h1><div>Limits and continuity.</div><div><span>Quiz on Friday.</span></div><h2>Week 2</h2>Derivatives<br>Chain rule<p>Practice set 2</p></body>",
      ),
    );
    const all = html.chunks.map((chunk) => chunk.text).join("\n");
    for (const expected of [
      "Course overview: read chapter 1.",
      "Limits and continuity.",
      "Quiz on Friday.",
      "Derivatives",
      "Chain rule",
      "Practice set 2",
    ]) {
      expect(all).toContain(expected);
    }
    expect(html.chunks.find((chunk) => chunk.text.includes("Limits"))?.locator).toBe("Week 1");
    expect(html.chunks.find((chunk) => chunk.text.includes("Chain rule"))?.locator).toBe("Week 2");
  });

  it("reads a large HTML page and a large DOCX within the limits", async () => {
    const rows = Array.from({ length: 3_000 }, (_, i) => `<p>Fact ${i}: cells divide.</p>`).join(
      "",
    );
    const html = await parseSource("html", text(`<h1>Biology</h1>${rows}`));
    expect(html.chunks.length).toBeGreaterThan(1);
    expect(html.chunks.every((chunk) => chunk.text.length <= 2_500)).toBe(true);

    const paragraph = (value: string) => `<w:p><w:r><w:t>${value}</w:t></w:r></w:p>`;
    const body = Array.from({ length: 20_000 }, (_, i) => paragraph(`Line ${i} &amp; more`)).join(
      "",
    );
    const docx = await parseSource(
      "docx",
      zipSync({ "word/document.xml": text(`<w:document><w:body>${body}</w:body></w:document>`) }),
    );
    expect(docx.chunks.length).toBeGreaterThan(1);
    expect(docx.chunks[0]?.text).toContain("Line 0 & more");
  });

  it("refuses a PPTX or DOCX with no readable parts", async () => {
    await expect(parseSource("pptx", zipSync({ "a.txt": text("x") }))).rejects.toThrow("no slides");
    await expect(parseSource("docx", zipSync({ "a.txt": text("x") }))).rejects.toThrow("no text");
  });
});
