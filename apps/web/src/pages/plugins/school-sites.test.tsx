// @vitest-environment jsdom
import { i18n } from "@lingui/core";
import type { BotSecretMetadata } from "@rakazo/contracts";
import { decodeLoginSecret } from "@rakazo/contracts";
import { flush } from "@rakazo/core/test-async";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { act } from "react";
import type { Root } from "react-dom/client";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const vault = vi.hoisted(() => ({ list: vi.fn(), put: vi.fn(), remove: vi.fn() }));

vi.mock("../../lib/query/rpc", () => ({
  rpc: { vault },
  rpcForSpace: () => ({ vault }),
  createSpaceRpc: () => ({ vault }),
  selectedSpaceId: () => null,
}));
vi.mock("@lingui/react/macro", () => {
  const t = (parts: TemplateStringsArray, ...values: unknown[]) =>
    parts.reduce((text, part, index) => `${text}${index > 0 ? values[index - 1] : ""}${part}`, "");
  return { useLingui: () => ({ t }), Trans: ({ children }: { children: ReactNode }) => children };
});

import { SchoolSites } from "./school-sites";

const FAKE_PASSWORD = "fake-password-SENTINEL-1";
const stamp = "2026-09-01T00:00:00.000Z";
const login = (row: Partial<BotSecretMetadata> & Pick<BotSecretMetadata, "name" | "origin">) =>
  ({
    auth: { type: "login" },
    title: row.name,
    note: "",
    createdAt: stamp,
    updatedAt: stamp,
    ...row,
  }) as BotSecretMetadata;

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  i18n.load("en", {});
  i18n.activate("en");
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vault.list.mockReset().mockResolvedValue([
    login({ name: "github", origin: "https://github.com" }),
    login({
      name: "brightspace",
      origin: "https://learn.example.edu",
      school: { platform: "brightspace", url: "https://learn.example.edu/d2l/home" },
    }),
  ]);
  vault.put.mockReset().mockResolvedValue({});
  vault.remove.mockReset().mockResolvedValue({ ok: true });
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

async function render() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  await act(async () =>
    root.render(
      <QueryClientProvider client={client}>
        <SchoolSites />
      </QueryClientProvider>,
    ),
  );
  await act(flush);
}

function byTestId<T extends HTMLElement = HTMLElement>(testId: string): T {
  const found = document.querySelector<T>(`[data-testid="${testId}"]`);
  if (!found) throw new Error(`Missing element: ${testId}`);
  return found;
}

function button(name: string) {
  const found = [...document.querySelectorAll("button")].find(
    (item) => item.textContent === name || item.getAttribute("aria-label") === name,
  );
  if (!found) throw new Error(`Missing button: ${name}`);
  return found;
}

async function click(target: HTMLElement) {
  await act(async () => target.click());
  await act(flush);
}

async function type(target: HTMLInputElement, value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(target, value);
    target.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

/** The dialog's field labelled `label`, found through its label as a person would. */
function field(label: string) {
  const labelled = [...byTestId("school-site-dialog").querySelectorAll("label")].find(
    (item) => item.textContent === label,
  );
  if (!labelled) throw new Error(`Missing field: ${label}`);
  return document.getElementById(labelled.htmlFor) as HTMLInputElement;
}

it("lists only school sites, and removes one's Vault login once confirmed", async () => {
  await render();
  const rows = [...document.querySelectorAll('[data-testid="school-site"]')];
  expect(rows.map((row) => row.textContent)).toEqual(["BBrightspacelearn.example.edu/d2l/home"]);

  await click(button("Remove Brightspace"));
  expect(vault.remove).not.toHaveBeenCalled();
  await click(button("Remove"));
  expect(vault.remove).toHaveBeenCalledWith({ name: "brightspace" });
});

it("saves a school's login on its site, filled from the school's name, with its sign-in page", async () => {
  await render();
  await click(byTestId("school-site-add"));
  await act(async () => byTestId("school-site-platform").click());
  const option = [...document.querySelectorAll<HTMLElement>('[role="option"]')].find(
    (item) => item.textContent === "Canvas",
  );
  await click(option!);
  await type(field("Address"), "umich");
  expect(byTestId("school-site-dialog").textContent).toContain("https://umich.instructure.com");
  await type(field("Username"), "student");
  await type(field("Password"), FAKE_PASSWORD);
  await click(button("Add sign-in page"));
  await type(byTestId<HTMLInputElement>("school-site-sign-in"), "http://sso.example.edu");
  expect(byTestId<HTMLButtonElement>("school-site-save").disabled).toBe(true);
  await type(byTestId<HTMLInputElement>("school-site-sign-in"), "sso.example.edu/login");
  await click(byTestId("school-site-save"));

  const [sent] = vault.put.mock.calls[0]!;
  expect(sent).toMatchObject({
    destination: { origin: "https://umich.instructure.com", auth: { type: "login" } },
    title: "Canvas",
    alsoOn: ["https://sso.example.edu"],
    school: { platform: "canvas", url: "https://umich.instructure.com" },
  });
  expect(decodeLoginSecret(sent.value).fields).toEqual([
    { label: "Username", value: "student", hidden: false },
    { label: "Password", value: FAKE_PASSWORD, hidden: true },
  ]);
  expect(document.querySelector('[data-testid="school-site-dialog"]')).toBeNull();
});
