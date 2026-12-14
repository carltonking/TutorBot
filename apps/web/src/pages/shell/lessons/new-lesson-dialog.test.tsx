// @vitest-environment jsdom

import type { ReactNode } from "react";
import { act } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createQueryRoot } from "../../../lib/query/query-root.test-support";
import { NewLessonDialog } from "./new-lesson-dialog";

const rpc = vi.hoisted(() => ({ lessons: { create: vi.fn() } }));
vi.mock("../../../lib/query/rpc", () => ({
  rpc,
  rpcForSpace: () => rpc,
  createSpaceRpc: () => rpc,
  selectedSpaceId: () => null,
}));
vi.mock("@lingui/react/macro", () => ({
  useLingui: () => ({
    t: (parts: TemplateStringsArray, ...values: unknown[]) => String.raw({ raw: parts }, ...values),
  }),
  Trans: ({ children }: { children: ReactNode }) => children,
}));

let root: ReturnType<typeof createQueryRoot>;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  root = createQueryRoot(document.body.appendChild(document.createElement("div")));
});
afterEach(async () => {
  await act(async () => root.unmount());
  document.body.innerHTML = "";
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

it("says plainly that the tutor has its fill of open lessons when the server refuses one", async () => {
  rpc.lessons.create.mockRejectedValue(
    Object.assign(new Error("Too many open lessons"), { code: "lesson_limit" }),
  );
  const onOpened = vi.fn();
  await act(async () =>
    root.render(
      <NewLessonDialog
        bot={{ id: "tutor-1", name: "Algebra tutor" }}
        onCancel={vi.fn()}
        onOpened={onOpened}
      />,
    ),
  );
  const input = document.querySelector("input");
  const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
  await act(async () => {
    setValue?.call(input, "Chapter review");
    input?.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(async () => document.querySelector("form")?.requestSubmit());
  await vi.waitFor(() =>
    expect(document.querySelector('[role="alert"]')?.textContent).toContain(
      "Algebra tutor already has 6 open lessons. Finish one to start another.",
    ),
  );
  expect(rpc.lessons.create).toHaveBeenCalledWith({ botId: "tutor-1", title: "Chapter review" });
  expect(onOpened).not.toHaveBeenCalled();
});
