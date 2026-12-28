import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import {
  bubbleFrameWidth,
  COMPOSER_PADDING,
  cardFrameWidth,
  TRANSCRIPT_CONTENT_PADDING,
} from "./transcript-layout";

const styles = readFileSync(new URL("../../styles.css", import.meta.url), "utf8");

function declaration(name: string): string {
  const matches = [...styles.matchAll(new RegExp(`${name}:\\s*([^;]+);`, "g"))];
  expect(matches).toHaveLength(1);
  return matches[0]![1]!.trim();
}

/** The column the gutter leaves in a pane, evaluated from the stylesheet's own formula. */
function columnWidth(pane: number): number {
  const rem = (value: string) => Number.parseFloat(value) * 16;
  const max = rem(declaration("--chat-column-max"));
  const terms = declaration("--chat-gutter")
    .replace(/^max\((.*)\)$/, "$1")
    .split(/,\s*/)
    .map((term) => {
      if (term.endsWith("rem")) return rem(term);
      if (term.endsWith("%")) return (Number.parseFloat(term) / 100) * pane;
      expect(term).toBe("(100% - var(--chat-column-max)) / 2");
      return (pane - max) / 2;
    });
  return pane - 2 * Math.max(...terms);
}

it("pads the transcript and the composer by the same gutter", () => {
  expect(TRANSCRIPT_CONTENT_PADDING).toContain("md:px-(--chat-gutter)");
  expect(COMPOSER_PADDING).toContain("md:px-(--chat-gutter)");
});

it("widens the column smoothly with the pane up to its maximum", () => {
  expect(columnWidth(700)).toBe(644);
  expect(columnWidth(1100)).toBe(1012);
  expect(columnWidth(1700)).toBe(1216);
  expect(columnWidth(3000)).toBe(1216);
  // No jump anywhere between: a 1px wider pane never gives a narrower or much wider column.
  for (let pane = 600; pane < 2400; pane++) {
    const step = columnWidth(pane + 1) - columnWidth(pane);
    expect(step).toBeGreaterThanOrEqual(0);
    expect(step).toBeLessThanOrEqual(1);
  }
});

it("lets bot replies use the column while user bubbles and cards keep a cap", () => {
  expect(bubbleFrameWidth("bot").replaceAll(/8rem|64rem/g, "")).not.toContain("rem");
  expect(bubbleFrameWidth("user")).toContain("42rem");
  const question = cardFrameWidth([{ kind: "ask", text: "Which city?", status: "pending" }]);
  const approval = cardFrameWidth([
    { kind: "ask", text: "Allow it?", status: "pending", approvalEffectId: "effect" },
  ]);
  expect(question).toContain("46rem");
  // As wide as the card itself, so the actions at the frame's edge sit beside it.
  expect(approval).toContain("36rem");
  // The hover reserve applies only on a hovering pointer at 1024px and wider.
  for (const frame of [bubbleFrameWidth("bot"), bubbleFrameWidth("user"), question, approval]) {
    const [base, wide] = frame.split(" ");
    expect(base).not.toContain("8rem");
    expect(wide).toMatch(
      /^\[@media\(hover:hover\)_and_\(min-width:64rem\)\]:.*calc\(100%_-_8rem\)/,
    );
  }
});
