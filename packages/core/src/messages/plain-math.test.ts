import { expectLinearTime } from "@rakazo/contracts/test-timing";
import { expect, it } from "vitest";
import { plainMathText } from "./plain-math.js";

it("reads formulas as plain symbols", () => {
  expect(plainMathText("Take $\\frac{1}{2}$ of $x^{2} + y_{n}$")).toBe("Take 1/2 of x² + yₙ");
  expect(plainMathText("$$\\frac{a+b}{c}\\cdot\\sqrt{x}$$")).toBe("(a+b)/c⋅√x");
  expect(plainMathText("$a \\le b \\ne \\pm\\infty \\to \\pi$")).toBe("a ≤ b ≠ ±∞ → π");
  expect(plainMathText("$\\left(x^{k}\\right)\\,$")).toBe("(xᵏ)");
  expect(plainMathText("$\\sqrt{\\frac{4L}{4\\pi B}}$")).toBe("√(4L/(4π B))");
});

it("reads sums, functions, text and roots the way they are said", () => {
  expect(plainMathText("$\\sum_{n=1}^{\\infty} \\frac{1}{n^2} = \\frac{\\pi^2}{6}$")).toBe(
    "Σₙ₌₁^∞ 1/n² = π²/6",
  );
  expect(plainMathText("$\\sin\\theta \\approx \\theta$ for small $\\theta$")).toBe(
    "sin θ ≈ θ for small θ",
  );
  expect(plainMathText("$v_{\\text{max}} = \\sqrt[3]{x}$")).toBe("vₘₐₓ = ∛x");
  expect(plainMathText("$\\mathbb{R}^n \\displaystyle\\unknowncommand x$")).toBe("Rⁿ x");
  expect(plainMathText("\\(a^2\\) and \\[b_0\\]")).toBe("a² and b₀");
});

it("leaves prices, escaped dollars and unclosed formulas as written", () => {
  expect(plainMathText("It costs $5 and $6.")).toBe("It costs $5 and $6.");
  expect(plainMathText("It costs \\$5, or $x$.")).toBe("It costs \\$5, or x.");
  expect(plainMathText("An open \\(x and $y")).toBe("An open \\(x and $y");
});

it("reads a run of unclosed openers in linear time", () => {
  const text = `$$ ${"\\( $ ".repeat(50_000)}`;
  expectLinearTime(() => expect(plainMathText(text)).toBe(text));
});
