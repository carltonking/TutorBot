// @vitest-environment jsdom
import { i18n } from "@lingui/core";
import type { RakazoDesktop } from "@rakazo/contracts";
import { QueryClient } from "@tanstack/react-query";
import type { ComponentProps, ReactNode } from "react";
import { act } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createQueryRoot as createRoot } from "../../lib/query/query-root.test-support";
import { OpenAtLoginRow } from "./OpenAtLoginRow";

vi.mock("@lingui/react/macro", () => ({
  useLingui: () => ({
    t: (strings: TemplateStringsArray, ...values: unknown[]) =>
      strings.reduce((text, part, index) => text + part + (values[index] ?? ""), ""),
  }),
  Trans: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("@rakazo/ui-web", () => ({
  Label: ({ children, htmlFor }: { children?: ReactNode; htmlFor?: string }) => (
    <label htmlFor={htmlFor}>{children}</label>
  ),
  Switch: ({
    checked,
    onCheckedChange,
    ...props
  }: Omit<ComponentProps<"input">, "onChange"> & {
    onCheckedChange: (checked: boolean) => void;
  }) => (
    <input
      type="checkbox"
      {...props}
      checked={checked}
      onChange={(event) => onCheckedChange(event.target.checked)}
    />
  ),
}));
vi.mock("../../lib/query/rpc", () => {
  const rpc = {};
  return { rpc, rpcForSpace: () => rpc, createSpaceRpc: () => rpc, selectedSpaceId: () => null };
});

let host: HTMLDivElement;
let root: ReturnType<typeof createRoot>;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  i18n.load("en", {});
  i18n.activate("en");
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host, new QueryClient({ defaultOptions: { queries: { retry: false } } }));
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  delete window.rakazoDesktop;
  vi.unstubAllGlobals();
});

function toggle() {
  return host.querySelector<HTMLInputElement>('[data-testid="open-at-login-toggle"]');
}

it("turns on opening at login through the desktop app and shows what it reads back", async () => {
  let open = false;
  const set = vi.fn(async (value: boolean) => {
    open = value;
    return open;
  });
  window.rakazoDesktop = {
    platform: "win32",
    openAtLogin: { get: async () => open, set },
  } as unknown as RakazoDesktop;
  await act(async () => root.render(<OpenAtLoginRow />));
  await vi.waitFor(() => expect(toggle()?.checked).toBe(false));
  await act(async () => toggle()!.click());
  await vi.waitFor(() => expect(toggle()?.checked).toBe(true));
  expect(set).toHaveBeenCalledExactlyOnceWith(true);
});

it("shows nothing where the desktop app cannot open at login", async () => {
  window.rakazoDesktop = { platform: "linux" } as RakazoDesktop;
  await act(async () => root.render(<OpenAtLoginRow />));
  expect(host.textContent).toBe("");
});
