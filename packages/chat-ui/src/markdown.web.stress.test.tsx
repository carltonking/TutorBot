// @vitest-environment jsdom

/**
 * Hostile or huge text in a chat bubble: a bot's reply can repeat whatever a web page or course
 * file put in front of it, so rendering must stay safe and finish whatever the text is.
 */
import { act } from "react";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { ChatMarkdown } from "./markdown.web";

const render = (text: string) => renderToStaticMarkup(<ChatMarkdown>{text}</ChatMarkdown>);

describe("web markdown under hostile input", () => {
  it("never turns raw HTML or a javascript: link into live markup", () => {
    const html = render(
      '<script>alert(1)</script><img src=x onerror="alert(1)"> [click](javascript:alert(1)) $\\href{javascript:alert(1)}{x}$',
    );
    expect(html).not.toMatch(/<script|<img[^>]*onerror|href="javascript:/i);
  });

  it("caps a formula's sizes, so one formula can't cover the whole chat", () => {
    const html = render("$\\rule{100000em}{100000em}$ and $\\kern{50000em}x$");
    expect(html).toContain("katex");
    // The source stays in the hidden annotation; only the drawn sizes are capped.
    expect(html).not.toMatch(/(?:width|height|margin-(?:left|right)):\s*(?:100000|50000)em/);
    expect(html).toContain("border-right-width:20em");
  });

  it("stops a self-expanding macro instead of hanging", () => {
    const html = render("$\\def\\a{\\a\\a}\\a$ and $\\def\\b{\\b}\\b$");
    expect(typeof html).toBe("string");
  });

  it("shows text nested too deep to parse as plain text instead of breaking the chat", async () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    // React reports the caught render error; the fallback is what this checks.
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const container = document.createElement("div");
    const root = createRoot(container);
    await act(async () => root.render(<ChatMarkdown>{`${"> ".repeat(5_000)}deep`}</ChatMarkdown>));
    expect(container.textContent).toContain("deep");
    await act(async () => root.unmount());
  });

  it("renders moderately nested quotes, lists, emphasis and braces", () => {
    for (const text of [
      `${"> ".repeat(1_000)}deep`,
      Array.from({ length: 200 }, (_, i) => `${"  ".repeat(i)}- level ${i}`).join("\n"),
      `${"*".repeat(20_000)}x`,
      `$${"{".repeat(5_000)}x${"}".repeat(5_000)}$`,
    ]) {
      expect(() => render(text)).not.toThrow();
    }
  });

  it("renders a very long reply full of formulas", () => {
    const text = Array.from(
      { length: 2_000 },
      (_, i) => `Step ${i}: $x_{${i}} = \\frac{${i}}{2}$ and **bold** \`code\``,
    ).join("\n");
    const html = render(text);
    expect(html.match(/class="katex"/g)?.length).toBe(2_000);
  });
});
