// @vitest-environment jsdom

import type { LessonPlan } from "@rakazo/contracts";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { LessonPlanCard } from "./lesson-plan-card";

vi.mock("@lingui/react/macro", () => ({
  useLingui: () => ({
    t: (parts: TemplateStringsArray, ...values: unknown[]) => String.raw({ raw: parts }, ...values),
  }),
}));

let root: ReturnType<typeof createRoot>;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  root = createRoot(document.body.appendChild(document.createElement("div")));
});
afterEach(async () => {
  await act(async () => root.unmount());
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
});

const plan: LessonPlan = {
  steps: [
    { text: "Read the definitions", status: "done" },
    { text: "Solve two-step equations", status: "doing" },
    { text: "Word problems", status: "todo" },
  ],
};

it("shows the step under way and how many are done, opening to the whole checklist", async () => {
  await act(async () => root.render(<LessonPlanCard plan={plan} />));
  const trigger = document.querySelector<HTMLButtonElement>('[data-testid="lesson-plan"]');
  expect(trigger?.textContent).toContain("Solve two-step equations");
  expect(trigger?.textContent).toContain("1/3");
  await act(async () => trigger?.click());
  const steps = [...document.querySelectorAll("[data-step-status]")];
  expect(steps.map((step) => step.getAttribute("data-step-status"))).toEqual([
    "done",
    "doing",
    "todo",
  ]);
  expect(steps[2]?.textContent).toContain("Word problems");
});

it("draws nothing until the tutor has made a plan", async () => {
  await act(async () => root.render(<LessonPlanCard plan={{ steps: [] }} />));
  expect(document.querySelector('[data-testid="lesson-plan"]')).toBeNull();
});
