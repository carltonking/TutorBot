// @vitest-environment jsdom

import { afterEach, expect, it } from "vitest";
import { readCodeEdit } from "./code-editor-storage";

afterEach(() => localStorage.clear());

it("reads a saved value that is valid JSON but not an edit as no edit", () => {
  for (const raw of ["null", "5", '"text"', "[]", "{}"]) {
    localStorage.setItem("tutorbot.codeEditor.card", raw);
    expect(readCodeEdit("card")).toBeNull();
  }
});
