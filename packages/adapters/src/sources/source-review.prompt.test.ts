import { describe, expect, it } from "vitest";
import {
  outlineCharsPerSource,
  SOURCE_REVIEW_OUTLINE_CHARS,
  sourceReviewPrompt,
} from "./source-review.prompt.js";

const file = (index: number, text = `p. 1: Topic ${index}\np. 2: More ${index}`) => ({
  id: `id-${index}`,
  name: `Week ${index}.pdf`,
  size: { count: 12, unit: "pages" as const },
  text,
});

describe("sourceReviewPrompt", () => {
  it("gives the outlines and removed files, and tells the bot not to read or quiz", () => {
    const prompt = sourceReviewPrompt({
      added: [file(1)],
      removed: [{ name: "Old.pdf" }],
      failed: [{ name: "Scan.pdf", error: "No text was found in this file." }],
    });
    expect(prompt).toContain('"Week 1.pdf" (id id-1, 12 pages)\np. 1: Topic 1');
    expect(prompt).toContain('Removed files:\n- "Old.pdf"');
    expect(prompt).toContain('"Scan.pdf": No text was found');
    expect(prompt).toMatch(/Do not read whole files/);
    expect(prompt).toMatch(/Do not quiz/);
  });

  it("lists the files past the overall cap by name and size, and says outlines were trimmed", () => {
    const outline = "p. 1: A topic line\n".repeat(60);
    const added = Array.from({ length: 400 }, (_, index) => file(index, outline));
    const prompt = sourceReviewPrompt({ added, removed: [], failed: [] });
    const outlined = prompt.match(/\(id id-\d+, 12 pages\)/g)!.length;
    expect(outlined).toBeLessThan(400);
    expect(outlined * outline.length).toBeLessThanOrEqual(SOURCE_REVIEW_OUTLINE_CHARS);
    expect(prompt).toContain("Outlines were trimmed to keep this review short");
    expect(prompt).toContain('- "Week 399.pdf" (12 pages)');
    expect(prompt).not.toContain("id-399");
  });

  it("shares the outline budget among many files, within one file's limits", () => {
    expect(outlineCharsPerSource(3)).toBe(1_500);
    expect(outlineCharsPerSource(400)).toBe(500);
  });
});
