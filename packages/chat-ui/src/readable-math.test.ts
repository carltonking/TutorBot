import { expect, it } from "vitest";
import { readableInlineTex } from "./readable-math";

it("sets a fraction in running text at display size", () => {
  expect(readableInlineTex("z = \\frac{\\lambda_{obs}-\\lambda_{em}}{\\lambda_{em}}")).toBe(
    "z = \\dfrac{\\lambda_{obs}-\\lambda_{em}}{\\lambda_{em}}",
  );
  expect(readableInlineTex("\\binom{n}{k} + \\frac12")).toBe("\\dbinom{n}{k} + \\dfrac12");
  expect(readableInlineTex("\\sqrt{\\frac{4L}{4\\pi B}}")).toBe("\\sqrt{\\dfrac{4L}{4\\pi B}}");
});

it("keeps fractions inside scripts and other fractions at their usual size", () => {
  expect(readableInlineTex("e^{-\\frac{x^2}{2}}")).toBe("e^{-\\frac{x^2}{2}}");
  expect(readableInlineTex("x^\\frac12")).toBe("x^\\frac12");
  expect(readableInlineTex("\\frac{1}{1+\\frac{1}{x}}")).toBe("\\dfrac{1}{1+\\frac{1}{x}}");
  expect(readableInlineTex("\\tfrac{1}{2}")).toBe("\\tfrac{1}{2}");
});

it("leaves escapes, unbalanced braces and other commands as written", () => {
  for (const tex of ["\\{x\\} \\, \\$5", "a}{b", "\\left( x \\right)", "\\fracture"]) {
    expect(readableInlineTex(tex)).toBe(tex);
  }
});
