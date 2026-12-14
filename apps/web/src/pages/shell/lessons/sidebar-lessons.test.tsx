// @vitest-environment jsdom

import type { LessonSummary } from "@rakazo/contracts";
import type { ReactNode } from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { SidebarLessons } from "./sidebar-lessons";

vi.mock("@lingui/react/macro", () => ({
  useLingui: () => ({
    t: (parts: TemplateStringsArray, ...values: unknown[]) => String.raw({ raw: parts }, ...values),
  }),
  Trans: ({ children }: { children: ReactNode }) => children,
}));

const lesson = (id: string, overrides: Partial<LessonSummary> = {}): LessonSummary => ({
  id,
  botId: "tutor-1",
  title: `Lesson ${id}`,
  state: "waiting_on_learner",
  unread: false,
  updatedAt: "2026-12-14T10:00:00.000Z",
  ...overrides,
});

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

it("nests the tutor's open lessons with the open one selected and unread ones marked", async () => {
  const onOpen = vi.fn();
  const lessons = [lesson("a"), lesson("b", { unread: true, state: "working" })];
  await act(async () =>
    root.render(
      <SidebarLessons lessons={lessons} activeLessonId="a" compact={false} onOpen={onOpen} />,
    ),
  );
  const rows = [...document.querySelectorAll("[data-roster-lesson-id]")];
  expect(rows.map((row) => row.getAttribute("data-roster-lesson-id"))).toEqual(["a", "b"]);
  expect(rows[0]?.getAttribute("aria-current")).toBe("page");
  expect(rows[1]?.getAttribute("aria-current")).toBeNull();
  expect(rows[1]?.querySelector("[data-roster-unread-dot]")).not.toBeNull();
  expect(rows[1]?.textContent).toContain("Tutor is working");
  await act(async () => (rows[1] as HTMLButtonElement).click());
  expect(onOpen).toHaveBeenCalledWith(lessons[1]);
});

it("draws nothing for a tutor with no open lessons", async () => {
  await act(async () =>
    root.render(
      <SidebarLessons lessons={[]} activeLessonId={undefined} compact={false} onOpen={vi.fn()} />,
    ),
  );
  expect(document.querySelector("[data-roster-lessons]")).toBeNull();
});
