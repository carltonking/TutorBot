import { randomUUID } from "node:crypto";
import type { FSWatcher } from "node:fs";
import { watch } from "node:fs";
import { mkdir, readdir, readFile, realpath, rename, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import type { RakazoDesktopSourceFile, RakazoDesktopSourceFolder } from "@rakazo/contracts";
import {
  SOURCE_FOLDER_MAX_FILES,
  SOURCE_MAX_BYTES,
  SOURCE_READABLE_EXTENSIONS,
} from "@rakazo/contracts";

/**
 * Folders a person linked to a bot, so the bot's sources follow the folder: the desktop app
 * remembers each one for the server it was linked on, lists the readable files in it, reads one
 * when the page uploads it, and tells the page when something in it changes. The page can only
 * reach a folder the person picked in the native dialog, and only readable source files inside it.
 */
type Linked = RakazoDesktopSourceFolder & { origin: string; path: string };

const STORE = "source-folders.json";
/** Enough for a semester of course folders; a picked home folder must not walk the whole disk. */
const MAX_FILES = SOURCE_FOLDER_MAX_FILES;
const MAX_DEPTH = 8;
/** Saving a file fires several events; the page syncs once they settle. */
const SETTLE_MS = 1500;
const READABLE = new Set<string>(SOURCE_READABLE_EXTENSIONS);

function readable(name: string): boolean {
  if (name.startsWith(".") || name.startsWith("~$")) return false;
  return READABLE.has(name.split(".").pop()?.toLowerCase() ?? "");
}

export type SourceFolderDeps = {
  userDataDir: string;
  /** The origin of the server the app window shows; null when no app window is open. */
  origin: () => string | null;
  /** Asks the person to choose a folder; null when they cancel. */
  chooseFolder: () => Promise<string | null>;
  /** Tells the app window that a linked folder changed. */
  notify: (folderId: string) => void;
};

export function createSourceFolders(deps: SourceFolderDeps) {
  const file = path.join(deps.userDataDir, STORE);
  let linked: Linked[] | null = null;
  const watchers = new Map<string, FSWatcher>();
  const timers = new Map<string, NodeJS.Timeout>();

  async function load(): Promise<Linked[]> {
    if (linked) return linked;
    try {
      const parsed: unknown = JSON.parse(await readFile(file, "utf8"));
      linked = Array.isArray(parsed) ? (parsed as Linked[]) : [];
    } catch {
      linked = [];
    }
    return linked;
  }

  /**
   * Changes to the list run one at a time. Two at once (removing two folders quickly) each
   * read the same list, and the second write put back the folder the first had removed; they
   * also shared one temporary file, so one of the renames failed.
   */
  let changes: Promise<unknown> = Promise.resolve();
  function change<T>(work: (all: Linked[]) => Promise<T>): Promise<T> {
    const next = changes.then(async () => work(await load()));
    // The next change waits for this one to settle; a failure still reaches this caller.
    changes = Promise.allSettled([next]);
    return next;
  }

  async function save(next: Linked[]) {
    linked = next;
    await mkdir(deps.userDataDir, { recursive: true });
    const temporary = `${file}.${process.pid}.${randomUUID()}.tmp`;
    await writeFile(temporary, JSON.stringify(next, null, 2));
    await rename(temporary, file);
  }

  /** A folder linked on the server the app window shows now; other servers' folders stay hidden. */
  async function own(folderId: unknown): Promise<Linked | null> {
    const origin = deps.origin();
    if (origin === null || typeof folderId !== "string") return null;
    return (await load()).find((entry) => entry.id === folderId && entry.origin === origin) ?? null;
  }

  function view(entry: Linked): RakazoDesktopSourceFolder {
    return { id: entry.id, botId: entry.botId, spaceId: entry.spaceId, name: entry.name };
  }

  function startWatching(entry: Linked) {
    if (watchers.has(entry.id)) return;
    try {
      const watcher = watch(entry.path, { recursive: true }, () => {
        clearTimeout(timers.get(entry.id));
        timers.set(
          entry.id,
          setTimeout(() => {
            timers.delete(entry.id);
            deps.notify(entry.id);
          }, SETTLE_MS),
        );
      });
      // A folder that was moved or deleted stops being watched; listing it reports it missing.
      watcher.on("error", () => stopWatching(entry.id));
      watchers.set(entry.id, watcher);
    } catch {
      // Missing folders are reported when the page lists them.
    }
  }

  function stopWatching(folderId: string) {
    watchers.get(folderId)?.close();
    watchers.delete(folderId);
    clearTimeout(timers.get(folderId));
    timers.delete(folderId);
  }

  async function walk(root: string): Promise<RakazoDesktopSourceFile[]> {
    const found: RakazoDesktopSourceFile[] = [];
    async function visit(dir: string, depth: number) {
      if (depth > MAX_DEPTH || found.length >= MAX_FILES) return;
      let entries: import("node:fs").Dirent[];
      try {
        entries = await readdir(dir, { withFileTypes: true });
      } catch {
        return;
      }
      // In name order, so a folder over the cap always lists the same files.
      entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
      for (const entry of entries) {
        if (found.length >= MAX_FILES) return;
        if (entry.name.startsWith(".")) continue;
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          await visit(full, depth + 1);
        } else if ((entry.isFile() || entry.isSymbolicLink()) && readable(entry.name)) {
          try {
            // A link is listed only when it leads to a file inside the folder, the same rule
            // `read` applies; a linked folder is never followed, so a loop can't trap the walk.
            if (entry.isSymbolicLink() && !(await realpath(full)).startsWith(root + path.sep)) {
              continue;
            }
            const info = await stat(full);
            if (!info.isFile()) continue;
            found.push({
              path: path.relative(root, full).split(path.sep).join("/"),
              size: info.size,
              modified: info.mtimeMs,
            });
          } catch {
            // Deleted while listing.
          }
        }
      }
    }
    await visit(root, 0);
    return found;
  }

  return {
    /** Picks a folder in the native dialog and links it to the bot. */
    async link(botId: unknown, spaceId: unknown): Promise<RakazoDesktopSourceFolder | null> {
      const origin = deps.origin();
      if (origin === null || typeof botId !== "string" || typeof spaceId !== "string") return null;
      const chosen = await deps.chooseFolder();
      if (chosen === null) return null;
      const folder = await realpath(chosen);
      return change(async (all) => {
        const existing = all.find(
          (entry) => entry.origin === origin && entry.botId === botId && entry.path === folder,
        );
        if (existing) return view(existing);
        const entry: Linked = {
          id: randomUUID(),
          botId,
          spaceId,
          name: path.basename(folder),
          origin,
          path: folder,
        };
        await save([...all, entry]);
        startWatching(entry);
        return view(entry);
      });
    },

    /** The folders linked on this server, which are watched from now on. */
    async list(): Promise<RakazoDesktopSourceFolder[]> {
      const origin = deps.origin();
      if (origin === null) return [];
      const mine = (await load()).filter((entry) => entry.origin === origin);
      for (const entry of mine) startWatching(entry);
      return mine.map(view);
    },

    /** The readable files in a linked folder, or null when the folder is gone. */
    async files(folderId: unknown): Promise<RakazoDesktopSourceFile[] | null> {
      const entry = await own(folderId);
      if (!entry) return null;
      try {
        if (!(await stat(entry.path)).isDirectory()) return null;
      } catch {
        return null;
      }
      startWatching(entry);
      return walk(entry.path);
    },

    /** One file of a linked folder as base64; null outside the folder or for other file types. */
    async read(folderId: unknown, relativePath: unknown): Promise<string | null> {
      const entry = await own(folderId);
      if (!entry || typeof relativePath !== "string") return null;
      if (!readable(path.basename(relativePath))) return null;
      try {
        const full = await realpath(path.join(entry.path, relativePath));
        // A link inside the folder can't lead the page to a file outside it.
        if (!full.startsWith(entry.path + path.sep)) return null;
        const info = await stat(full);
        if (!info.isFile() || info.size > SOURCE_MAX_BYTES) return null;
        return (await readFile(full)).toString("base64");
      } catch {
        return null;
      }
    },

    /** Stops following a folder; the sources it added stay. */
    async unlink(folderId: unknown): Promise<boolean> {
      const entry = await own(folderId);
      if (!entry) return false;
      stopWatching(entry.id);
      await change((all) => save(all.filter((other) => other.id !== entry.id)));
      return true;
    },

    close() {
      for (const id of [...watchers.keys()]) stopWatching(id);
    },
  };
}
