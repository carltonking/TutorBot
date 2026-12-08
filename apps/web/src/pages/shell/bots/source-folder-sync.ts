import type { RakazoDesktopSourceFolder } from "@rakazo/contracts";
import { SOURCE_MAX_BYTES } from "@rakazo/contracts";
import { bestEffort } from "@rakazo/logging/best-effort";
import type { QueryClient } from "@tanstack/react-query";
import { useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { desktopBridge } from "../../../lib/platform/desktop";
import { spaceQueries, useQueryUserId } from "../../../lib/query/query";
import { rpcForSpace } from "../../../lib/query/rpc";
import { sourceNameFromPath } from "./source-folders";

/**
 * Keeps a bot's sources in step with the folders linked to it on this computer: a file added or
 * changed in the folder is uploaded (replacing the source it updates), and a file deleted from it
 * removes its source. What was uploaded from each file is remembered on this computer, beside the
 * folder it came from. A source the person removed in the app stays removed until its file changes.
 */
type Synced = Record<string, { modified: number; size: number; sourceId: string }>;

const KEY = "tutorbot:source-folder:";

function readSynced(folderId: string): Synced {
  try {
    return JSON.parse(window.localStorage.getItem(KEY + folderId) ?? "{}") as Synced;
  } catch {
    return {};
  }
}

function writeSynced(folderId: string, synced: Synced) {
  try {
    window.localStorage.setItem(KEY + folderId, JSON.stringify(synced));
  } catch {
    // Without storage, the next sync uploads the folder's files again.
  }
}

type SyncContext = { userId: string | null; queryClient: QueryClient };

/** A sync per folder at a time; a change while one runs starts one more after it. */
const running = new Map<string, Promise<void>>();
const again = new Set<string>();

async function syncOnce(folder: RakazoDesktopSourceFolder, context: SyncContext) {
  const bridge = desktopBridge()?.sourceFolders;
  if (!bridge) return;
  const files = await bridge.files(folder.id);
  // A moved or deleted folder keeps its sources until it is back or unlinked.
  if (!files) return;
  const rpc = rpcForSpace(folder.spaceId);
  const synced = readSynced(folder.id);
  // Each file shows in the bot's Sources as soon as it is in, not after the whole folder.
  const showChange = () => {
    writeSynced(folder.id, synced);
    const list = spaceQueries(context.userId, folder.spaceId).sources.list;
    return context.queryClient.invalidateQueries({
      queryKey: list.queryKey({ input: { botId: folder.botId } }),
    });
  };
  for (const file of files) {
    const before = synced[file.path];
    if (before && before.modified === file.modified && before.size === file.size) continue;
    if (file.size > SOURCE_MAX_BYTES) continue;
    const contentBase64 = await bridge.read(folder.id, file.path);
    if (contentBase64 === null) continue;
    try {
      const created = await rpc.sources.upload({
        botId: folder.botId,
        name: sourceNameFromPath(`${folder.name}/${file.path}`),
        mimeType: "application/octet-stream",
        contentBase64,
      });
      if (before) {
        await bestEffort(
          "remove the source a changed file replaced",
          rpc.sources.remove({ botId: folder.botId, sourceId: before.sourceId }),
        );
      }
      synced[file.path] = { modified: file.modified, size: file.size, sourceId: created.id };
      await showChange();
    } catch {
      // A file the server refuses is tried again when it changes or the app restarts.
    }
  }
  const present = new Set(files.map((file) => file.path));
  for (const [path, entry] of Object.entries(synced)) {
    if (present.has(path)) continue;
    await bestEffort(
      "remove the source of a deleted file",
      rpc.sources.remove({ botId: folder.botId, sourceId: entry.sourceId }),
    );
    delete synced[path];
    await showChange();
  }
}

export function syncSourceFolder(
  folder: RakazoDesktopSourceFolder,
  context: SyncContext,
): Promise<void> {
  const current = running.get(folder.id);
  if (current) {
    again.add(folder.id);
    return current;
  }
  const run = (async () => {
    do {
      again.delete(folder.id);
      await bestEffort("sync a linked source folder", syncOnce(folder, context));
    } while (again.has(folder.id));
    running.delete(folder.id);
  })();
  running.set(folder.id, run);
  return run;
}

/** Stops following a folder; the sources it added stay. */
export async function unlinkSourceFolder(folderId: string) {
  await desktopBridge()?.sourceFolders?.unlink(folderId);
  try {
    window.localStorage.removeItem(KEY + folderId);
  } catch {
    // Nothing was stored.
  }
}

/** Syncs every linked folder when the app opens, then each one whenever its files change. */
export function useSourceFolderSync() {
  const userId = useQueryUserId();
  const queryClient = useQueryClient();
  useEffect(() => {
    const bridge = desktopBridge()?.sourceFolders;
    if (!bridge || !userId) return;
    const context = { userId, queryClient };
    const syncAll = async (only?: string) => {
      for (const folder of await bridge.list()) {
        if (only === undefined || folder.id === only) void syncSourceFolder(folder, context);
      }
    };
    void bestEffort("sync linked source folders", syncAll());
    return bridge.onChange((folderId) => {
      void bestEffort("sync a changed source folder", syncAll(folderId));
    });
  }, [userId, queryClient]);
}
