// @vitest-environment jsdom

import { act } from "react";
import { createRoot } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { LessonLinkCard } from "./lesson-link-card";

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

it("links the course chat's lesson card to the lesson under its tutor", async () => {
  await act(async () =>
    root.render(
      <MemoryRouter>
        <LessonLinkCard
          block={{ kind: "lesson", lessonId: "lesson-7", title: "Chapter review" }}
          botId="tutor-1"
        />
      </MemoryRouter>,
    ),
  );
  const link = document.querySelector('[data-testid="lesson-link"]');
  expect(link?.getAttribute("href")).toBe("/app/tutor-1/l/lesson-7");
  expect(link?.textContent).toContain("Chapter review");
});
