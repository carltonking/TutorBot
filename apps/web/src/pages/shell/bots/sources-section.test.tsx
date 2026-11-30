// @vitest-environment jsdom

import type { BotSource } from "@rakazo/contracts";
import { SOURCE_MAX_BYTES } from "@rakazo/contracts";
import { flush } from "@rakazo/core/test-async";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { act } from "react";
import type { Root } from "react-dom/client";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const rpcMock = vi.hoisted(() => ({
  sources: { list: vi.fn(), upload: vi.fn(), remove: vi.fn() },
}));
vi.mock("../../../lib/query/rpc", () => ({
  rpc: rpcMock,
  rpcForSpace: () => rpcMock,
  createSpaceRpc: () => rpcMock,
  selectedSpaceId: () => null,
}));
vi.mock("@lingui/react/macro", () => ({
  useLingui: () => ({
    t: (parts: TemplateStringsArray, ...values: unknown[]) =>
      parts.reduce(
        (text, part, index) => `${text}${index > 0 ? values[index - 1] : ""}${part}`,
        "",
      ),
  }),
  Trans: ({ children }: { children: ReactNode }) => children,
  Plural: ({ value, one, other }: { value: number; one: string; other: string }) =>
    (value === 1 ? one : other).replace("#", String(value)),
}));

import { SourcesSection } from "./sources-section";

let queryClient: QueryClient;
let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  rpcMock.sources.list.mockReset().mockResolvedValue([]);
  rpcMock.sources.upload.mockReset();
  rpcMock.sources.remove.mockReset();
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  queryClient.clear();
  vi.unstubAllGlobals();
});

async function mount() {
  await act(async () =>
    root.render(
      <QueryClientProvider client={queryClient}>
        <SourcesSection botId="bot-fixture" />
      </QueryClientProvider>,
    ),
  );
  await act(flush);
}

function source(overrides: Partial<BotSource>): BotSource {
  return {
    id: "source-fixture",
    botId: "bot-fixture",
    name: "notes.pdf",
    kind: "pdf",
    status: "ready",
    error: null,
    size: 10,
    pageCount: null,
    needsOcrPages: 0,
    createdAt: "2026-01-01T00:00:00.000Z",
    ...overrides,
  };
}

async function pick(files: File[], testId = "bot-sources-input") {
  const input = container.querySelector<HTMLInputElement>(`[data-testid="${testId}"]`)!;
  Object.defineProperty(input, "files", { value: files, configurable: true });
  await act(async () => {
    input.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await act(flush);
}

it("says the bot teaches from added files when there are none", async () => {
  await mount();
  expect(container.textContent).toContain("This bot teaches from files added here.");
  expect(container.textContent).toContain("Add files");
  expect(container.querySelector("li")).toBeNull();
});

it("lists the newest file first with what happened to each", async () => {
  rpcMock.sources.list.mockResolvedValue([
    source({ id: "a", name: "old.pdf", pageCount: 12, createdAt: "2026-01-01T00:00:00.000Z" }),
    source({
      id: "b",
      name: "lecture.pptx",
      kind: "pptx",
      pageCount: 1,
      createdAt: "2026-01-03T00:00:00.000Z",
    }),
    source({ id: "c", name: "scan.pdf", status: "parsing", createdAt: "2026-01-04T00:00:00.000Z" }),
    source({
      id: "d",
      name: "broken.docx",
      kind: "docx",
      status: "failed",
      error: "No readable text.",
      createdAt: "2026-01-02T00:00:00.000Z",
    }),
    source({
      id: "e",
      name: "mixed.pdf",
      pageCount: 4,
      needsOcrPages: 2,
      createdAt: "2025-12-31T00:00:00.000Z",
    }),
  ]);
  await mount();
  const rows = [...container.querySelectorAll("li")].map((row) => row.textContent);
  expect(rows).toEqual([
    "scan.pdfReading…",
    "lecture.pptx1 slide",
    "broken.docxNo readable text.",
    "old.pdf12 pages",
    "mixed.pdf4 pagesNeeds OCR on 2 pages",
  ]);
});

it("refuses a file over the size limit without uploading it", async () => {
  await mount();
  const big = new File(["x"], "textbook.pdf", { type: "application/pdf" });
  Object.defineProperty(big, "size", { value: SOURCE_MAX_BYTES + 1 });
  await pick([big]);
  expect(rpcMock.sources.upload).not.toHaveBeenCalled();
  expect(container.querySelector('[role="alert"]')?.textContent).toBe(
    "textbook.pdf: Too large. The limit is 100 MB.",
  );
});

it("uploads each picked file as base64 and shows it in the list", async () => {
  const created = source({ id: "new", name: "notes.txt", kind: "text", status: "parsing" });
  rpcMock.sources.upload.mockResolvedValue(created);
  rpcMock.sources.list.mockResolvedValueOnce([]).mockResolvedValue([created]);
  await mount();
  await pick([new File(["hello"], "notes.txt", { type: "text/plain" })]);
  expect(rpcMock.sources.upload).toHaveBeenCalledWith({
    botId: "bot-fixture",
    name: "notes.txt",
    mimeType: "text/plain",
    contentBase64: "aGVsbG8=",
  });
  expect(container.querySelector('[role="alert"]')).toBeNull();
  expect(container.querySelector("li")?.textContent).toBe("notes.txtReading…");
});

it("removes a file after confirming", async () => {
  rpcMock.sources.list.mockResolvedValueOnce([source({ id: "a", name: "old.pdf" })]);
  rpcMock.sources.list.mockResolvedValue([]);
  rpcMock.sources.remove.mockResolvedValue({ ok: true });
  await mount();
  await act(async () =>
    container.querySelector<HTMLButtonElement>('[aria-label="Remove old.pdf"]')!.click(),
  );
  expect(rpcMock.sources.remove).not.toHaveBeenCalled();
  const confirm = [...document.querySelectorAll("[role='alertdialog'] button")].find(
    (button) => button.textContent === "Remove",
  ) as HTMLButtonElement;
  await act(async () => confirm.click());
  await act(flush);
  expect(rpcMock.sources.remove).toHaveBeenCalledWith({ botId: "bot-fixture", sourceId: "a" });
  expect(container.querySelector("li")).toBeNull();
});

it("uploads a picked folder's readable files named by their path and skips the rest", async () => {
  rpcMock.sources.upload.mockResolvedValue(source({ id: "new", name: "x", status: "parsing" }));
  await mount();
  const inFolder = (name: string, path: string) => {
    const file = new File(["hello"], name, { type: "text/plain" });
    Object.defineProperty(file, "webkitRelativePath", { value: path });
    return file;
  };
  await pick(
    [
      inFolder("notes.txt", "Calc II/Week 3/notes.txt"),
      inFolder(".DS_Store", "Calc II/.DS_Store"),
      inFolder("solutions.zip", "Calc II/solutions.zip"),
    ],
    "bot-sources-folder-input",
  );
  expect(rpcMock.sources.upload).toHaveBeenCalledOnce();
  expect(rpcMock.sources.upload).toHaveBeenCalledWith(
    expect.objectContaining({ name: "Calc II › Week 3 › notes.txt" }),
  );
  const skipped = container.querySelector('[data-testid="bot-sources-skipped"]')?.textContent;
  expect(skipped).toContain("Skipped 2 files that can't be read:");
  expect(skipped).toContain("Calc II › .DS_Store: hidden system file");
  expect(skipped).toContain("Calc II › solutions.zip: .zip files aren't supported");
});

it("folds the section away and remembers it", async () => {
  rpcMock.sources.list.mockResolvedValue([source({ id: "a", name: "notes.pdf" })]);
  await mount();
  const toggle = container.querySelector<HTMLButtonElement>("button[aria-expanded]")!;
  expect(toggle.getAttribute("aria-expanded")).toBe("true");
  await act(async () => toggle.click());
  expect(toggle.getAttribute("aria-expanded")).toBe("false");
  expect(
    container.querySelector('[data-testid="bot-sources"]')?.closest("[hidden]"),
  ).not.toBeNull();
  expect(toggle.textContent).toContain("(1)");
  expect(window.localStorage.getItem("tutorbot:sources-open")).toBe("false");
  window.localStorage.removeItem("tutorbot:sources-open");
});
