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
