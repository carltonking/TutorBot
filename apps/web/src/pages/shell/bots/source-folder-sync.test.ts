// @vitest-environment jsdom

import type { BotSource, RakazoDesktopSourceFile } from "@rakazo/contracts";
import { SOURCE_FOLDER_MAX_FILES } from "@rakazo/contracts";
import { deferred } from "@rakazo/core/test-async";
import { QueryClient } from "@tanstack/react-query";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const rpcMock = vi.hoisted(() => ({
  sources: { list: vi.fn(), upload: vi.fn(), remove: vi.fn() },
}));
vi.mock("../../../lib/query/rpc", () => ({ rpcForSpace: () => rpcMock }));
vi.mock("../../../lib/query/query", () => ({
  spaceQueries: () => ({ sources: { list: { queryKey: () => ["sources"] } } }),
  useQueryUserId: () => "user-fixture",
}));

import { syncSourceFolder, unlinkSourceFolder } from "./source-folder-sync";

const folder = {
  id: "folder-fixture",
  botId: "bot-fixture",
  spaceId: "space-fixture",
  name: "Course",
};
const storeKey = `tutorbot:source-folder:${folder.id}`;

/** A stand-in for the desktop app's folder bridge: reading stops once the folder is unlinked. */
function linkFolder(files: RakazoDesktopSourceFile[]) {
  let linked = true;
  const bridge = {
    files: vi.fn(async () => (linked ? files : null)),
    read: vi.fn(async () => (linked ? btoa("course notes") : null)),
    unlink: vi.fn(async () => {
      linked = false;
      return true;
    }),
  };
  vi.stubGlobal("rakazoDesktop", { sourceFolders: bridge });
  return bridge;
}

function uploaded(id: string, name: string): BotSource {
  return {
    id,
    botId: folder.botId,
    name,
    kind: "pdf",
    status: "parsing",
    error: null,
    size: 12,
    pageCount: null,
    needsOcrPages: 0,
    createdAt: "2026-12-08T10:00:00Z",
  };
}

beforeEach(() => {
  rpcMock.sources.list.mockReset().mockResolvedValue([]);
  rpcMock.sources.upload.mockReset();
  rpcMock.sources.remove.mockReset().mockResolvedValue({ ok: true });
  window.localStorage.clear();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

it("unlinking a folder mid-sync waits for the upload in flight, then stops and keeps no record", async () => {
  linkFolder([
    { path: "a.pdf", size: 12, modified: 1 },
    { path: "b.pdf", size: 12, modified: 1 },
  ]);
  const firstUpload = deferred<BotSource>();
  rpcMock.sources.upload.mockReturnValueOnce(firstUpload.promise);
  const context = { userId: "user-fixture", queryClient: new QueryClient() };

  const sync = syncSourceFolder(folder, context);
  await vi.waitFor(() => expect(rpcMock.sources.upload).toHaveBeenCalledTimes(1));

  let unlinked = false;
  const unlink = unlinkSourceFolder(folder.id).then(() => {
    unlinked = true;
  });
  await Promise.resolve();
  // The upload already sent is still out, so the folder is not reported gone yet.
  expect(unlinked).toBe(false);

  firstUpload.resolve(uploaded("source-a", "Course › a.pdf"));
  await unlink;
  await sync;
  // The second file was never sent, and nothing about the folder is remembered.
  expect(rpcMock.sources.upload).toHaveBeenCalledTimes(1);
  expect(window.localStorage.getItem(storeKey)).toBeNull();
});

it("removes the source of a deleted file, but not when the listing was cut at the cap", async () => {
  const context = { userId: "user-fixture", queryClient: new QueryClient() };
  window.localStorage.setItem(
    storeKey,
    JSON.stringify({ "old.pdf": { modified: 1, size: 12, sourceId: "source-old" } }),
  );
  // A listing at the cap may simply have left old.pdf out.
  const many = Array.from({ length: SOURCE_FOLDER_MAX_FILES }, (_, i) => ({
    path: `${String(i).padStart(4, "0")}.pdf`,
    size: 12,
    modified: 1,
  }));
  rpcMock.sources.list.mockResolvedValue(
    many.map((file, i) => uploaded(`source-${i}`, `Course › ${file.path}`)),
  );
  linkFolder(many);
  await syncSourceFolder(folder, context);
  expect(rpcMock.sources.remove).not.toHaveBeenCalled();
  expect(rpcMock.sources.upload).not.toHaveBeenCalled();

  // A complete listing without the file means it was deleted.
  linkFolder([]);
  rpcMock.sources.list.mockResolvedValue([]);
  await syncSourceFolder(folder, context);
  expect(rpcMock.sources.remove).toHaveBeenCalledWith({
    botId: folder.botId,
    sourceId: "source-old",
  });
});
