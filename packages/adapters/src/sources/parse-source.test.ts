import { strToU8, zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { parseSource } from "./parse-source.js";
import { chunksFor, MAX_SOURCE_CHUNKS, SourceParseError } from "./source-chunking.js";
import { sanitizeSourceName, sourceKind } from "./source-kinds.js";

const text = (value: string) => strToU8(value);

function slideXml(...lines: string[]) {
  const paragraphs = lines.map((line) => `<a:p><a:r><a:t>${line}</a:t></a:r></a:p>`).join("");
  return `<p:sld><p:txBody>${paragraphs}<a:p><a:fld id="1"><a:t>7</a:t></a:fld></a:p></p:txBody></p:sld>`;
}

describe("source parsing", () => {
  it("keeps the slide number of each PPTX slide in the order the deck shows them, with notes", async () => {
    const deck = zipSync({
      "ppt/slides/slide1.xml": text(slideXml("Second in the deck &amp; more")),
      "ppt/slides/slide2.xml": text(slideXml("First in the deck", "Two lines")),
      "ppt/slides/_rels/slide2.xml.rels": text(
        '<Relationships><Relationship Target="../notesSlides/notesSlide1.xml"/></Relationships>',
      ),
      "ppt/notesSlides/notesSlide1.xml": text(slideXml("Say this aloud")),
      "ppt/presentation.xml": text(
        '<p:sldIdLst><p:sldId id="1" r:id="rIdB"/><p:sldId id="2" r:id="rIdA"/></p:sldIdLst>',
      ),
      "ppt/_rels/presentation.xml.rels": text(
        '<Relationships><Relationship Id="rIdA" Target="slides/slide1.xml"/><Relationship Id="rIdB" Target="slides/slide2.xml"/></Relationships>',
      ),
    });
    const parsed = await parseSource("pptx", deck);
    expect(parsed.pageCount).toBe(2);
    expect(parsed.chunks).toEqual([
      {
        position: 1,
        locator: "slide 1",
        text: "First in the deck\nTwo lines\n\nNotes: Say this aloud",
      },
      { position: 2, locator: "slide 2", text: "Second in the deck & more" },
    ]);
  });

  it("starts a DOCX section at each heading and locates it by the heading text", async () => {
    const paragraph = (value: string, style?: string) =>
      `<w:p>${style ? `<w:pPr><w:pStyle w:val="${style}"/></w:pPr>` : ""}<w:r><w:t xml:space="preserve">${value}</w:t></w:r></w:p>`;
    const docx = zipSync({
      "word/document.xml": text(
        `<w:document><w:body>${paragraph("Preface text")}${paragraph("Cell biology", "Heading1")}${paragraph("Cells divide.")}${paragraph("Mitosis", "Heading2")}${paragraph("Four phases.")}</w:body></w:document>`,
      ),
    });
    const { chunks } = await parseSource("docx", docx);
    expect(chunks.map(({ position, locator }) => [position, locator])).toEqual([
      [1, "part 1"],
      [2, "Cell biology"],
      [3, "Mitosis"],
    ]);
    expect(chunks[2]?.text).toBe("Mitosis\nFour phases.");
  });

  it("splits a long page on paragraph boundaries and keeps its locator", () => {
    const paragraph = "Sentence about enzymes. ".repeat(40).trim();
    const chunks = chunksFor(3, "p. 3", `${paragraph}\n\n${paragraph}\n\n${paragraph}`);
    expect(chunks.length).toBeGreaterThan(1);
    expect(new Set(chunks.map((chunk) => chunk.locator))).toEqual(new Set(["p. 3"]));
    expect(chunks.every((chunk) => chunk.text.length <= 2_500)).toBe(true);
  });

  it("locates Markdown by heading, HTML by heading, and plain text by part", async () => {
    const markdown = await parseSource(
      "text",
      text("# Intro\nHello\n```\n# not a heading\n```\n## Next\nBye"),
    );
    expect(markdown.chunks.map((chunk) => chunk.locator)).toEqual(["Intro", "Next"]);
    const html = await parseSource(
      "html",
      text(
        "<h1>Ohm's law</h1><script>alert(1)</script><p>V = IR</p><h2>Power</h2><ul><li>P = VI</li></ul>",
      ),
    );
    expect(html.chunks).toEqual([
      { position: 1, locator: "Ohm's law", text: "Ohm's law\nV = IR" },
      { position: 2, locator: "Power", text: "Power\nP = VI" },
    ]);
    const plain = await parseSource("text", text("one\n\ntwo"));
    expect(plain.chunks.map((chunk) => chunk.locator)).toEqual(["part 1"]);
  });

  it("marks an image as needing OCR without parsing it, and refuses damaged or oversized files", async () => {
    expect(await parseSource("image", new Uint8Array([1]))).toEqual({
      chunks: [],
      pageCount: 1,
      needsOcrPages: 1,
    });
    await expect(parseSource("pptx", text("not a zip"))).rejects.toBeInstanceOf(SourceParseError);
    const many = Array.from({ length: MAX_SOURCE_CHUNKS + 1 }, (_, i) => `# H${i}\nx`).join("\n");
    await expect(parseSource("text", text(many))).rejects.toThrow("Too long to index");
  });

  it("reads each PDF page as one chunk and counts pages without a text layer", async () => {
    const pdf = minimalPdf(["Photosynthesis makes sugar from light.", ""]);
    const parsed = await parseSource("pdf", pdf);
    expect(parsed.pageCount).toBe(2);
    expect(parsed.needsOcrPages).toBe(1);
    expect(parsed.chunks).toHaveLength(1);
    expect(parsed.chunks[0]).toMatchObject({ position: 1, locator: "p. 1" });
    expect(parsed.chunks[0]?.text).toContain("Photosynthesis");
  });

  it("names source types by extension first and strips path characters from names", () => {
    expect(sourceKind("week1.PPTX", "application/octet-stream")).toBe("pptx");
    expect(sourceKind("notes", "text/markdown; charset=utf-8")).toBe("text");
    expect(sourceKind("a.exe", "application/octet-stream")).toBeNull();
    expect(sanitizeSourceName("../../etc/pass\u0000wd.pdf")).toBe(".. .. etc pass wd.pdf");
  });
});

/** A valid single-font PDF with one line of text per page; pdf.js rebuilds a missing xref table. */
function minimalPdf(pages: string[]): Uint8Array {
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
  return strToU8(`${body}trailer\n<< /Root 1 0 R /Size ${objects.length} >>\n%%EOF`);
}
