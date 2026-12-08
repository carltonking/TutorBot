import { sanitizeSourceName } from "@rakazo/core";
import { expect, it } from "vitest";
import { isReadableSourceFile, sourceNameFromPath } from "./source-folders";

it("keeps course documents from a folder and skips hidden and unreadable files", () => {
  expect(isReadableSourceFile("Lecture 5.PDF")).toBe(true);
  expect(isReadableSourceFile("slides.pptx")).toBe(true);
  expect(isReadableSourceFile(".DS_Store")).toBe(false);
  expect(isReadableSourceFile("solutions.zip")).toBe(false);
});

it("names a file by its folders and keeps the file name when the path is long", () => {
  expect(sourceNameFromPath("Calc II/Week 3/notes.pdf")).toBe("Calc II › Week 3 › notes.pdf");
  const long = sourceNameFromPath(`${"a".repeat(300)}/notes.pdf`);
  expect(long.length).toBe(200);
  expect(long.endsWith("notes.pdf")).toBe(true);
});

it("names a file exactly as the server stores it, so a folder sync finds its source again", () => {
  // Double spaces, tabs, backslashes and invisible right-to-left marks all occur in real file
  // names; the server collapses or drops each of them.
  const cases = [
    ["Week  2/Notes\t1.pdf", "Week 2 › Notes 1.pdf"],
    ["Week 2/a\\b.pdf", "Week 2 › a b.pdf"],
    ["‏מבוא/‎שיעור 1.pdf", "מבוא › שיעור 1.pdf"],
    [" spaced /name .pdf", "spaced › name .pdf"],
  ];
  for (const [path, stored] of cases) expect(sourceNameFromPath(path!)).toBe(stored);
  // Every name is already in its stored form: cleaning it again changes nothing.
  for (const path of ["Café/Résumé.pdf", "数学/微积分.pdf", `${"😀".repeat(150)}/x.pdf`]) {
    const name = sourceNameFromPath(path);
    expect(sanitizeSourceName(name)).toBe(name);
    expect(name).not.toMatch(/^…[\uDC00-\uDFFF]/);
  }
});
