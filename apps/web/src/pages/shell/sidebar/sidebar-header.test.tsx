// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { SidebarHeader } from "./sidebar-header";

vi.mock("@lingui/react/macro", () => ({
  useLingui: () => ({
    t: (strings: TemplateStringsArray, ...values: unknown[]) =>
      strings.reduce((text, part, index) => text + part + (values[index] ?? ""), ""),
  }),
}));
vi.mock("../app-rail", () => ({ useAppRail: () => false }));
vi.mock("../bots/bot-picker", () => ({ BotCreatePicker: () => null }));

let host: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

async function render(path: string) {
  await act(async () =>
    root.render(
      <MemoryRouter initialEntries={[path]}>
        <SidebarHeader
          createMenuOpen={false}
          setCreateMenuOpen={vi.fn()}
          activityMode={false}
          toggleActivityMode={vi.fn()}
          setBotsSidebarCollapsedPref={vi.fn()}
          bots={[]}
          setMobileSidebarOpen={vi.fn()}
          setPanel={vi.fn()}
          navigate={vi.fn()}
          setNewSpaceOpen={vi.fn()}
          openAgentImport={vi.fn()}
          setCreateBotOpen={vi.fn()}
        />
      </MemoryRouter>,
    ),
  );
}

it("shows the Dashboard button pressed on the assignments page", async () => {
  await render("/app/assignments");
  const button = host.querySelector('[data-testid="sidebar-dashboard"]');
  expect(button?.getAttribute("aria-pressed")).toBe("true");
});

it("leaves the Dashboard button unpressed elsewhere", async () => {
  await render("/app/chat");
  const button = host.querySelector('[data-testid="sidebar-dashboard"]');
  expect(button?.getAttribute("aria-pressed")).toBe("false");
});
