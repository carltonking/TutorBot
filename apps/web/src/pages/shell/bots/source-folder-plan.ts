import type { BotSource } from "@rakazo/contracts";
import { sourceNameFromPath } from "./source-folders";

/**
 * Deciding what a folder sync must do, kept apart from the uploading so it can be tested.
 *
 * A file's source is found by its name ("Course › Week 2 › Lecture 3.pdf"), which is unique
 * inside a folder. So a file the bot already has, even one added before the folder was linked,
 * is not uploaded again, and extra copies of it (from adding the same folder twice) are removed.
 */
export type SyncedFile = { modified: number; size: number; sourceId: string };
export type Synced = Record<string, SyncedFile>;
export type FolderFile = { path: string; size: number; modified: number };

export type FileStep =
  /** Nothing to upload: remember `sourceId` for the file. */
  | { kind: "keep"; file: FolderFile; sourceId: string; removeIds: string[] }
  /** Upload the file, then remove the sources it replaces. */
  | { kind: "upload"; file: FolderFile; name: string; removeIds: string[] }
  /** The person removed this file's source in the app: it stays removed until the file changes. */
  | { kind: "skip"; file: FolderFile; removeIds: string[] };

/** The name a file of a folder gets as a source. */
export function folderSourceName(folderName: string, path: string): string {
  return sourceNameFromPath(`${folderName}/${path}`);
}

/** The top folder of a source added from a folder, or null for a file added on its own. */
export function sourceFolderName(sourceName: string): string | null {
  const parts = sourceName.split(" › ");
  return parts.length > 1 ? (parts[0] ?? null) : null;
}

export function planFile(
  file: FolderFile,
  name: string,
  before: SyncedFile | undefined,
  existing: readonly BotSource[],
): FileStep {
  // Oldest first, so the copy the bot has had longest is the one kept.
  const matches = existing
    .filter((source) => source.name === name)
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  const others = (keepId: string) =>
    matches.filter((source) => source.id !== keepId).map((source) => source.id);
  const unchanged = before && before.modified === file.modified && before.size === file.size;
  if (unchanged) {
    const kept =
      matches.find((source) => source.id === before.sourceId) ??
      matches.find((source) => source.size === file.size);
    if (!kept) return { kind: "skip", file, removeIds: [] };
    return { kind: "keep", file, sourceId: kept.id, removeIds: others(kept.id) };
  }
  // Never synced from here: a source of the same name and size is this file, added earlier.
  if (!before) {
    const same = matches.find((source) => source.size === file.size);
    if (same) return { kind: "keep", file, sourceId: same.id, removeIds: others(same.id) };
  }
  return { kind: "upload", file, name, removeIds: matches.map((source) => source.id) };
}

/** Sources of files gone from the folder, which are removed. */
export function goneFiles(files: readonly FolderFile[], synced: Synced): string[] {
  const present = new Set(files.map((file) => file.path));
  return Object.keys(synced).filter((path) => !present.has(path));
}

export type SourceGroup = { folder: string; sources: BotSource[] };

/** Sources added from a folder, gathered under it in list order, and the files added on their own. */
export function groupSources(sources: readonly BotSource[], linkedNames: readonly string[]) {
  const folders = new Map<string, BotSource[]>(linkedNames.map((name) => [name, []]));
  const loose: BotSource[] = [];
  for (const source of sources) {
    const folder = sourceFolderName(source.name);
    if (folder === null) loose.push(source);
    else folders.set(folder, [...(folders.get(folder) ?? []), source]);
  }
  const groups: SourceGroup[] = [...folders].map(([folder, list]) => ({ folder, sources: list }));
  return { groups, loose };
}
