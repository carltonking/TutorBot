// @vitest-environment jsdom

import { i18n } from "@lingui/core";
import type { LoginFieldInput } from "@rakazo/contracts";
import { deferred } from "@rakazo/core/test-async";
import type { ReactNode } from "react";
import { act } from "react";
import type { Root } from "react-dom/client";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

vi.mock("@lingui/react/macro", () => ({
  Trans: ({ children }: { children: ReactNode }) => children,
  useLingui: () => ({
    t: (parts: TemplateStringsArray, ...values: unknown[]) => String.raw(parts, ...values),
  }),
}));
const favicon = vi.hoisted(() => ({ icon: null as string | null, asked: [] as string[] }));
vi.mock("@rakazo/chat-ui/web", () => ({
  ChatMarkdown: ({ children }: { children: ReactNode }) => <span>{children}</span>,
  useLinkFavicon: (href: string) => {
    if (href) favicon.asked.push(href);
    return { icon: href ? favicon.icon : null, unusable: () => undefined };
  },
}));
const rpc = vi.hoisted(() => ({
  bots: { update: vi.fn(async () => ({})), restoreInstructions: vi.fn(async () => ({})) },
}));
vi.mock("../../lib/query/rpc", () => ({
  rpc,
  rpcForSpace: () => rpc,
  createSpaceRpc: () => rpc,
  selectedSpaceId: () => null,
}));
// A card's editor lists the vault's saved contacts; these cards need none.
vi.mock("../vault/use-vault-contacts", () => ({ useVaultContacts: () => [] }));

import type { AskBlock } from "./AskCard";
import { AskCard } from "./AskCard";

let root: Root;
let container: HTMLDivElement;

beforeEach(() => {
  // The app renders only once I18nBootstrap has activated a locale; the refusal text is shared.
  i18n.load("en", {});
  i18n.activate("en");
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

async function render(
  block: AskBlock,
  onDismiss: () => Promise<void> = async () => undefined,
  onAnswer: (
    text: string,
    fields?: LoginFieldInput[],
    remember?: false,
  ) => Promise<void> = async () => undefined,
  answerIsSeparate?: boolean,
) {
  await act(async () =>
    root.render(
      <AskCard
        block={block}
        answerIsSeparate={answerIsSeparate}
        canAnswer
        canDismiss
        onAnswer={onAnswer}
        onDismiss={onDismiss}
      />,
    ),
  );
}

function button(name: string) {
  return [...container.querySelectorAll("button")].find((item) => item.textContent === name);
}

async function type(label: string, value: string) {
  await act(async () => {
    const input = container.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`)!;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

const options: AskBlock = {
  kind: "ask",
  text: "Which rule finds $\\frac{d}{dx}\\sin(x^2)$?",
  status: "pending",
  actions: [
    { id: "choice-1", label: "Product rule" },
    { id: "choice-2", label: "Chain rule" },
  ],
};

function other() {
  return container.querySelector<HTMLInputElement>('input[aria-label="Something else"]')!;
}

async function submitOther() {
  await act(async () => {
    other().closest("form")!.requestSubmit();
  });
}

it("never sends an empty or whitespace-only typed answer", async () => {
  const onAnswer = vi.fn(async () => undefined);
  await render(options, undefined, onAnswer);
  for (const value of ["", "   ", "\t\n "]) {
    await type("Something else", value);
    expect(container.querySelector('button[aria-label="Send answer"]')).toBeNull();
    await submitOther();
  }
  expect(onAnswer).not.toHaveBeenCalled();
});

it("sends a typed answer once when Enter is pressed again while it is sending", async () => {
  const sending = deferred<void>();
  const onAnswer = vi.fn(() => sending.promise);
  await render(options, undefined, onAnswer);
  await type("Something else", "Quotient rule");
  await submitOther();
  await submitOther();
  // The options can't be clicked while the typed answer is on its way either.
  await act(async () => button("AProduct rule")?.click());
  expect(onAnswer).toHaveBeenCalledTimes(1);
  await act(async () => sending.resolve());
  expect(button("CQuotient rule")?.getAttribute("aria-pressed")).toBe("true");
});

it("keeps what was typed after a failed send, so it can be sent again", async () => {
  const onAnswer = vi
    .fn<(text: string) => Promise<void>>()
    .mockRejectedValueOnce(new Error("offline"))
    .mockResolvedValueOnce(undefined);
  await render(options, undefined, onAnswer);
  await type("Something else", "Power rule");
  await submitOther();
  expect(container.textContent).toContain("offline");
  expect(other().value).toBe("Power rule");
  await submitOther();
  expect(onAnswer).toHaveBeenLastCalledWith("Power rule");
  expect(button("CPower rule")?.getAttribute("aria-pressed")).toBe("true");
});

it("sends a very long typed answer whole, trimmed, and math as one formula", async () => {
  const onAnswer = vi.fn(async () => undefined);
  await render(options, undefined, onAnswer);
  const long = `  ${"because the inner function changes ".repeat(600)}  `;
  await type("Something else", long);
  await submitOther();
  expect(onAnswer).toHaveBeenLastCalledWith(long.trim());

  // A fresh card: the first one has collapsed to the answer it sent.
  await act(async () => root.unmount());
  root = createRoot(container);
  await render({ ...options, text: "Derivative?" }, undefined, onAnswer);
  await type("Something else", "2x\\cos(x^2)");
  await submitOther();
  expect(onAnswer).toHaveBeenLastCalledWith("$2x\\cos(x^2)$");
});

it("shows a typed answer that matches an option as that option, with its own letter", async () => {
  await render({ ...options, status: "answered", answer: "  chain RULE " });
  expect(button("BChain rule")?.getAttribute("aria-pressed")).toBe("true");
  expect(container.querySelectorAll("button")).toHaveLength(1);
});

it("collapses an answered card to the typed answer, and offers no typing once answered or expired", async () => {
  await render({ ...options, status: "answered", answer: "L'Hôpital's rule" });
  expect(button("CL'Hôpital's rule")?.getAttribute("aria-pressed")).toBe("true");
  expect(container.querySelector('input[aria-label="Something else"]')).toBeNull();

  await render({ ...options, status: "answered", answer: "Chain rule", expired: true });
  expect(container.querySelector('input[aria-label="Something else"]')).toBeNull();
  expect(container.textContent).toContain("Expired");
});
