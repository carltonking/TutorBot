// @vitest-environment jsdom

import { EditorView } from "@codemirror/view";
import { i18n } from "@lingui/core";
import type { CodeEditorBlock } from "@rakazo/contracts";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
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
vi.mock("@rakazo/chat-ui/web", () => ({
  ChatMarkdown: ({ children }: { children: ReactNode }) => <span>{children}</span>,
}));
const rpc = vi.hoisted(() => ({
  computer: { runCode: vi.fn() },
  threads: { send: vi.fn(async () => ({ seq: 1 })) },
}));
vi.mock("../../lib/query/rpc", () => ({
  rpc,
  rpcForSpace: () => rpc,
  createSpaceRpc: () => rpc,
  selectedSpaceId: () => null,
}));

import { CodeEditorCard } from "./CodeEditorCard";

const block: CodeEditorBlock = {
  kind: "code_editor",
  id: "call-1",
  title: "Fix the sum",
  language: "python",
  code: "print(1 + 1",
  instructions: "Make it print 2.",
};

let root: Root;
let container: HTMLDivElement;

beforeEach(() => {
  i18n.load("en", {});
  i18n.activate("en");
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  localStorage.clear();
  rpc.computer.runCode.mockReset();
  rpc.threads.send.mockClear();
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

async function render(card: ReactNode = <Card />) {
  await act(async () =>
    root.render(<QueryClientProvider client={new QueryClient()}>{card}</QueryClientProvider>),
  );
  // The editor loads on first show.
  await vi.waitFor(() => expect(container.querySelector(".cm-editor")).not.toBeNull());
}

function Card() {
  return (
    <CodeEditorCard
      block={block}
      storageKey="message-1:call-1"
      runBotId="bot-1"
      sendTarget={{ botId: "bot-1" }}
    />
  );
}

/** Replaces the editor's text the way typing does: through a CodeMirror transaction. */
async function typeCode(code: string) {
  const view = EditorView.findFromDOM(container.querySelector<HTMLElement>(".cm-editor")!)!;
  await act(async () =>
    view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: code } }),
  );
}

function button(name: string) {
  return [...container.querySelectorAll("button")].find(
    (item) => item.textContent === name || item.getAttribute("aria-label") === name,
  )!;
}

it("runs the edited code on the bot's computer and shows what it printed", async () => {
  rpc.computer.runCode.mockResolvedValue({
    status: "ran",
    stdout: "2\n",
    stderr: "",
    exitCode: 0,
    durationMs: 420,
    timedOut: false,
    truncated: false,
  });
  await render();
  await typeCode("print(1 + 1)");
  await act(async () => button("Run").click());

  expect(rpc.computer.runCode).toHaveBeenCalledWith({
    botId: "bot-1",
    language: "python",
    code: "print(1 + 1)",
  });
  await vi.waitFor(() =>
    expect(container.querySelector('[data-testid="code-run-output"]')?.textContent).toContain(
      "2",
    ),
  );
  expect(container.textContent).toContain("Exit code 0");
});

it("sends the code to the tutor as a fenced block, with the output of that same code", async () => {
  rpc.computer.runCode.mockResolvedValue({
    status: "ran",
    stdout: "2\n",
    stderr: "",
    exitCode: 0,
    durationMs: 10,
    timedOut: false,
    truncated: false,
  });
  await render();
  await typeCode("print(1 + 1)");
  await act(async () => button("Run").click());
  await vi.waitFor(() => expect(container.textContent).toContain("Exit code 0"));
  await act(async () => button("Send to tutor").click());

  await vi.waitFor(() => expect(rpc.threads.send).toHaveBeenCalledOnce());
  const sent = rpc.threads.send.mock.calls[0]![0] as { botId: string; text: string };
  expect(sent.botId).toBe("bot-1");
  expect(sent.text).toContain("```python\nprint(1 + 1)\n```");
  expect(sent.text).toContain("Output (exit code 0):\n\n```text\n2\n```");
});

it("says plainly when the bot has no computer and still sends without one", async () => {
  rpc.computer.runCode.mockResolvedValue({ status: "no_computer" });
  await render();
  await act(async () => button("Run").click());
  await vi.waitFor(() =>
    expect(container.textContent).toContain("This bot has no computer to run code on."),
  );
  await act(async () => button("Send to tutor").click());
  await vi.waitFor(() => expect(rpc.threads.send).toHaveBeenCalledOnce());
  const sent = rpc.threads.send.mock.calls[0]![0] as { text: string };
  expect(sent.text).toContain("```python\nprint(1 + 1\n```");
  expect(sent.text).not.toContain("Output");
});

it("keeps edits through a reload and resets to the starting code", async () => {
  await render();
  await typeCode("print(2)");
  await act(async () => root.unmount());
  root = createRoot(container);
  await render();
  const view = () => EditorView.findFromDOM(container.querySelector<HTMLElement>(".cm-editor")!)!;
  expect(view().state.doc.toString()).toBe("print(2)");

  await act(async () => button("Reset to the starting code").click());
  expect(view().state.doc.toString()).toBe(block.code);
});
