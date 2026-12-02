import { describe, expect, it } from "vitest";
import { buildSourceOutline, fuseRankings } from "./bot-sources.js";

const page = (n: number, text: string) => ({ locator: `p. ${n}`, text });

function lecture(pages: number) {
  const titles = ["Cell structure", "Membranes", "Respiration", "Photosynthesis", "Genetics"];
  return Array.from({ length: pages }, (_, index) => {
    const n = index + 1;
    if (n === 1) return page(n, "BIO 101\nIntroduction to Cell Biology\nFall term");
    if (n === 2) return page(n, "Contents\n1 Cell structure\n2 Membranes\n3 Respiration");
    return page(n, `${titles[n % titles.length]} ${n}\nBody text of page ${n} that goes on.`);
  });
}

describe("buildSourceOutline", () => {
  it("lists each page with its first meaningful line", () => {
    const { text, total, omitted } = buildSourceOutline(lecture(3), 1500);
    expect(text.split("\n")).toEqual(["p. 1: BIO 101", "p. 2: Contents", "p. 3: Photosynthesis 3"]);
    expect([total, omitted]).toEqual([3, 0]);
  });

  it("skips empty and number-only lines, collapses whitespace and cuts long lines", () => {
    const long = `A  very   long ${"heading ".repeat(20)}`;
    const { text } = buildSourceOutline(
      [page(1, `\n  \n12\n•\n${long}`), page(2, "   \n3\n")],
      1500,
    );
    const [line, ...rest] = text.split("\n");
    expect(rest).toEqual([]);
    expect(line).toMatch(/^p\. 1: A very long heading heading/);
    expect(line!.length).toBeLessThanOrEqual("p. 1: ".length + 80);
    expect(line!.endsWith("…")).toBe(true);
  });

  it("folds pieces of one long page into one entry and skips a repeated line", () => {
    const chunks = [
      { locator: "p. 1", text: "Lecture 4\nRespiration" },
      { locator: "p. 1", text: "Second piece of the same page" },
      { locator: "p. 2", text: "Lecture 4\nGlycolysis" },
      { locator: "p. 3", text: "Glycolysis" },
    ];
    expect(buildSourceOutline(chunks, 1500).text.split("\n")).toEqual([
      "p. 1: Lecture 4",
      "p. 2: Glycolysis",
    ]);
  });

  it("shows a heading section once, since its locator is the heading", () => {
    const { text } = buildSourceOutline(
      [
        { locator: "Chapter 1", text: "Chapter 1\nBody" },
        { locator: "part 2", text: "Loose text" },
      ],
      1500,
    );
    expect(text.split("\n")).toEqual(["Chapter 1", "part 2: Loose text"]);
  });

  it("keeps the opening pages and samples the rest evenly within the cap", () => {
    const pages = lecture(400);
    const { text, total, omitted } = buildSourceOutline(pages, 1500);
    expect(text.length).toBeLessThanOrEqual(1500);
    const lines = text.split("\n");
    expect(lines.slice(0, 3)).toEqual([
      "p. 1: BIO 101",
      "p. 2: Contents",
      "p. 3: Photosynthesis 3",
    ]);
    expect(total).toBe(400);
    expect(omitted).toBeGreaterThan(300);
    expect(lines.at(-1)).toBe(
      `(${omitted} of 400 sections omitted; sampled evenly after the opening ones)`,
    );
    const sampled = lines.slice(0, -1).map((line) => Number(/^p\. (\d+):/.exec(line)![1]));
    expect(sampled).toEqual([...sampled].sort((a, b) => a - b));
    // Samples reach the end of the file, not just the start.
    expect(sampled.at(-1)!).toBeGreaterThan(350);
  });

  it("is empty for a source with no title-like text", () => {
    expect(buildSourceOutline([page(1, "12\n\n 3 ")], 1500)).toEqual({
      text: "",
      total: 0,
      omitted: 0,
    });
  });
});

describe("fuseRankings", () => {
  it("puts an id found fairly high in both lists above one found first in only one", () => {
    expect(
      fuseRankings([
        ["a", "both"],
        ["b", "both"],
      ]),
    ).toEqual(["both", "a", "b"]);
  });

  it("keeps the earlier list's order on ties", () => {
    expect(fuseRankings([["keyword"], ["meaning"]])).toEqual(["keyword", "meaning"]);
  });
});
