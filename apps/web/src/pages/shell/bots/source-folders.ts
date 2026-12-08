import { SOURCE_READABLE_EXTENSIONS } from "@rakazo/contracts";
import { sanitizeSourceName } from "@rakazo/core";

/** A file to add as a source, named with the folders it came from: "Week 3 › Lecture 5.pdf". */
export type PickedSource = { file: File; name: string };

const NAME_MAX = 200;

/** Whether a file in a picked folder is worth uploading: a readable type, not a hidden file. */
export function isReadableSourceFile(name: string): boolean {
  if (name.startsWith(".")) return false;
  const extension = name.split(".").pop()?.toLowerCase() ?? "";
  return (SOURCE_READABLE_EXTENSIONS as readonly string[]).includes(extension);
}

/**
 * A display name for a file at `path` ("Week 3/Lecture 5.pdf"), keeping its file name if cut.
 * It is cleaned exactly as the server cleans a name it stores, so a file found again (in a
 * linked folder, or a folder added twice) matches the source it was uploaded as. Without that,
 * a file named with a double space or an invisible right-to-left mark never matched its source,
 * and each change to it added another copy instead of replacing the old one.
 */
export function sourceNameFromPath(path: string): string {
  const name = path.split("/").filter(Boolean).join(" › ");
  let start = name.length - NAME_MAX + 1;
  // Never start the kept end with the second half of an emoji.
  if (start > 0 && /[\uDC00-\uDFFF]/.test(name[start] ?? "")) start += 1;
  const cut = start > 0 ? `…${name.slice(start)}` : name;
  return sanitizeSourceName(cut);
}

/** Files from a picker: a folder pick carries each file's path inside the folder. */
export function pickedFromList(files: FileList | File[]): PickedSource[] {
  return [...files].map((file) => ({
    file,
    name: sourceNameFromPath(file.webkitRelativePath || file.name),
  }));
}

function readEntries(reader: FileSystemDirectoryReader): Promise<FileSystemEntry[]> {
  return new Promise((resolve, reject) => reader.readEntries(resolve, reject));
}

function entryFile(entry: FileSystemFileEntry): Promise<File> {
  return new Promise((resolve, reject) => entry.file(resolve, reject));
}

async function walk(entry: FileSystemEntry, into: PickedSource[]): Promise<void> {
  if (entry.isFile) {
    const file = await entryFile(entry as FileSystemFileEntry);
    into.push({ file, name: sourceNameFromPath(entry.fullPath) });
    return;
  }
  if (!entry.isDirectory) return;
  const reader = (entry as FileSystemDirectoryEntry).createReader();
  // A directory reader returns its entries in batches until an empty one.
  for (let batch = await readEntries(reader); batch.length; batch = await readEntries(reader)) {
    for (const child of batch) await walk(child, into);
  }
}

/** Files dropped on the page, opening any dropped folders and everything inside them. */
export async function pickedFromDrop(transfer: DataTransfer): Promise<PickedSource[]> {
  const entries = [...transfer.items]
    .map((item) => (item.kind === "file" ? item.webkitGetAsEntry() : null))
    .filter((entry): entry is FileSystemEntry => entry !== null);
  if (!entries.length) return pickedFromList(transfer.files);
  const picked: PickedSource[] = [];
  for (const entry of entries) await walk(entry, picked);
  return picked;
}
