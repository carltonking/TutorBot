import type { RakazoDesktopSourceFolder } from "@rakazo/contracts";
import { SOURCE_FOLDER_MAX_FILES, SOURCE_MAX_BYTES } from "@rakazo/contracts";
import { bestEffort } from "@rakazo/logging/best-effort";
import type { QueryClient } from "@tanstack/react-query";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { desktopBridge } from "../../../lib/platform/desktop";
import { spaceQueries, useQueryUserId } from "../../../lib/query/query";
import { rpcForSpace } from "../../../lib/query/rpc";
import type { Synced } from "./source-folder-plan";
import { folderSourceName, goneFiles, planFile } from "./source-folder-plan";

/**
 * Keeps a bot's sources in step with the folders linked to it on this computer: a file added or
 * changed in the folder is uploaded (replacing the source it updates), and a file deleted from it
 * removes its source. What was uploaded from each file is remembered on this computer, beside the
 * folder it came from. A source the person removed in the app stays removed until its file changes.
 */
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
/**
 * Folders being unlinked. A sync that is still running for one stops at its next step and
 * remembers nothing, so it can't add files back or leave its record behind once the folder goes.
 */
const unlinking = new Set<string>();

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
    if (!unlinking.has(folder.id)) writeSynced(folder.id, synced);
    const list = spaceQueries(context.userId, folder.spaceId).sources.list;
    return context.queryClient.invalidateQueries({
      queryKey: list.queryKey({ input: { botId: folder.botId } }),
    });
  };
  const removeAll = async (ids: string[]) => {
    for (const sourceId of ids) {
      await bestEffort(
        "remove a replaced or duplicate source",
        rpc.sources.remove({ botId: folder.botId, sourceId }),
      );
    }
  };
  // What the bot already has, so files it holds (even from before the link) aren't sent again.
  const existing = await rpc.sources.list({ botId: folder.botId });
  for (const file of files) {
    if (unlinking.has(folder.id)) return;
    const step = planFile(
      file,
      folderSourceName(folder.name, file.path),
      synced[file.path],
      existing,
    );
    if (step.kind === "skip") continue;
    if (step.kind === "keep") {
      const changed = synced[file.path]?.sourceId !== step.sourceId || step.removeIds.length > 0;
      await removeAll(step.removeIds);
      synced[file.path] = { modified: file.modified, size: file.size, sourceId: step.sourceId };
      if (changed) await showChange();
      continue;
    }
    if (file.size > SOURCE_MAX_BYTES) continue;
    const contentBase64 = await bridge.read(folder.id, file.path);
    if (contentBase64 === null) continue;
    try {
      const created = await rpc.sources.upload({
        botId: folder.botId,
        name: step.name,
        mimeType: "application/octet-stream",
        contentBase64,
      });
      await removeAll(step.removeIds);
      synced[file.path] = { modified: file.modified, size: file.size, sourceId: created.id };
      await showChange();
    } catch {
      // A file the server refuses is tried again when it changes or the app restarts.
    }
  }
  if (unlinking.has(folder.id)) return;
  // A listing at the desktop app's cap may have left files out: missing is not deleted then,
  // or a folder that grew past the cap would drop sources the bot still needs.
  const complete = files.length < SOURCE_FOLDER_MAX_FILES;
  for (const path of complete ? goneFiles(files, synced) : []) {
    const entry = synced[path];
    if (entry) await removeAll([entry.sourceId]);
    delete synced[path];
    await showChange();
  }
  if (!unlinking.has(folder.id)) writeSynced(folder.id, synced);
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

/**
 * Stops following a folder; the sources it added stay. Resolves only once a sync that was
 * running for it has stopped, so an upload it had already sent is in the bot's list by then
 * and a caller removing the folder's sources removes that one too.
 */
export async function unlinkSourceFolder(folderId: string) {
  unlinking.add(folderId);
  try {
    await desktopBridge()?.sourceFolders?.unlink(folderId);
    await running.get(folderId);
    try {
      window.localStorage.removeItem(KEY + folderId);
    } catch {
      // Nothing was stored.
    }
  } finally {
    unlinking.delete(folderId);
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

/** The folders on this computer linked to bots; read again after one is linked or unlinked. */
export const LINKED_FOLDERS_KEY = ["desktop", "source-folders"] as const;

const NO_FOLDERS: RakazoDesktopSourceFolder[] = [];

export function useLinkedFolders(botId: string): RakazoDesktopSourceFolder[] {
  const bridge = desktopBridge()?.sourceFolders;
  const all =
    useQuery({
      queryKey: LINKED_FOLDERS_KEY,
      queryFn: () => bridge?.list() ?? Promise.resolve(NO_FOLDERS),
      enabled: Boolean(bridge),
    }).data ?? NO_FOLDERS;
  return all.filter((folder) => folder.botId === botId);
}
