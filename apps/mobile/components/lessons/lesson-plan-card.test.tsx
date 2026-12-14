// @vitest-environment jsdom

import type { ReactNode } from "react";
import { act, createElement } from "react";
import type { Root } from "react-dom/client";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { resetI18nForTests } from "../../lib/i18n/i18n";
import { LessonPlanCard } from "./lesson-plan-card";

vi.mock("react-native", () => ({
  StyleSheet: { create: <T,>(styles: T) => styles },
  View: ({
    testID,
    accessibilityLabel,
    children,
  }: {
    testID?: string;
    accessibilityLabel?: string;
    children?: ReactNode;
  }) => createElement("div", { "data-testid": testID, "aria-label": accessibilityLabel }, children),
  Text: ({ style, children }: { style: { color: string }[]; children: ReactNode }) =>
    createElement("span", { "data-color": style.at(-1)?.color }, children),
}));
vi.mock("../../lib/native/native", () => ({
  useMobileTokens: () => ({ card: "card", foreground: "ink", mutedForeground: "muted" }),
}));
vi.mock("../native/native-symbol", () => ({
  NativeSymbol: ({ ios }: { ios: string }) => createElement("i", { "data-symbol": ios }),
}));

let container: HTMLDivElement;
let root: Root;
beforeEach(() => {
  resetI18nForTests();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

it("shows each step with its status symbol, finished steps quiet", () => {
  act(() =>
    root.render(
      <LessonPlanCard
        plan={{
          steps: [
            { text: "Read the chapter", status: "done" },
            { text: "Work an example", status: "doing" },
            { text: "Try a quiz", status: "todo" },
          ],
        }}
      />,
    ),
  );
  const steps = [...container.querySelectorAll('[data-testid="lesson-plan"] > div')];
  expect(
    steps.map((step) => ({
      label: step.getAttribute("aria-label"),
      symbol: step.querySelector("i")?.dataset.symbol,
      color: step.querySelector("span")?.dataset.color,
    })),
  ).toEqual([
    { label: "Done: Read the chapter", symbol: "checkmark.circle", color: "muted" },
    { label: "In progress: Work an example", symbol: "circle.dotted", color: "ink" },
    { label: "To do: Try a quiz", symbol: "circle.dashed", color: "ink" },
  ]);
});

it("draws nothing for a plan without steps", () => {
  act(() => root.render(<LessonPlanCard plan={{ steps: [] }} />));
  expect(container.innerHTML).toBe("");
});
