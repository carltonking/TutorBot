import type { CodeEditorLanguage } from "@rakazo/contracts";
import { CodeEditorLanguage as CodeEditorLanguageSchema } from "@rakazo/contracts";
import { readStoredString, writeStoredString } from "../preferences/stored-preference";

/**
 * A person's edits to a code editor card are kept on this device, keyed by the card, so they
 * survive a reload. The card's starting code stays in the message; Reset goes back to it.
 */
const STORAGE_PREFIX = "tutorbot.codeEditor.";

export type SavedCodeEdit = { code: string; language?: CodeEditorLanguage };

/** The key for a bot's card: its message and the card's own id. */
export function codeEditorCardKey(messageId: string, blockId: string): string {
  return `${messageId}:${blockId}`;
}

/** The key for the editor a person opened themselves from a chat's composer. */
export function codeEditorDraftKey(chatKey: string): string {
  return `draft:${chatKey}`;
}

export function readCodeEdit(key: string): SavedCodeEdit | null {
  const raw = readStoredString(STORAGE_PREFIX + key);
  if (raw === null) return null;
  try {
    const saved = JSON.parse(raw) as { code?: unknown; language?: unknown } | null;
    // Valid JSON that isn't an edit (such as "null" left by an extension or another version)
    // reads as no edit, instead of breaking the card when it reads `.code`.
    if (typeof saved?.code !== "string") return null;
    const language = CodeEditorLanguageSchema.safeParse(saved.language);
    return { code: saved.code, ...(language.success ? { language: language.data } : {}) };
  } catch (error) {
    // A value another version wrote in another shape reads as no edit.
    if (error instanceof SyntaxError) return null;
    throw error;
  }
}

/** Saves an edit, or forgets it with `null` (after Reset, or once a draft is sent). */
export function writeCodeEdit(key: string, edit: SavedCodeEdit | null): void {
  writeStoredString(STORAGE_PREFIX + key, edit === null ? null : JSON.stringify(edit));
}
