import { expect, it } from "vitest";
import { asMathAnswer, hasMath } from "./math-answer";

it("wraps LaTeX-looking input as a formula and leaves words and delimited math alone", () => {
  expect(asMathAnswer("\\sin(x^2)+C")).toBe("$\\sin(x^2)+C$");
  expect(asMathAnswer("x^2/2")).toBe("$x^2/2$");
  expect(asMathAnswer("not sure")).toBe("not sure");
  expect(asMathAnswer("so $x_1$ works")).toBe("so $x_1$ works");
  expect(asMathAnswer("  ")).toBe("");
});

it("tells a formula from a dollar amount", () => {
  expect(hasMath("let $u = x^2$ here")).toBe(true);
  expect(hasMath("$\\sin u + C$")).toBe(true);
  expect(hasMath("$u=1$ to $u=10$")).toBe(true);
  expect(hasMath("$x$")).toBe(true);
  expect(hasMath("costs $5 and $10")).toBe(false);
  expect(hasMath("between $5 and $10 per credit")).toBe(false);
  expect(hasMath("no math")).toBe(false);
});
