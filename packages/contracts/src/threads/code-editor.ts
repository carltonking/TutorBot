import * as z from "zod";
import { Id } from "../ids.js";

/**
 * The languages a code editor card can hold. The order is the one a person picks from, most
 * taught first. "plaintext" is for anything else (a config file, pseudocode, an answer).
 */
export const CODE_EDITOR_LANGUAGES = [
  "python",
  "javascript",
  "typescript",
  "java",
  "c",
  "cpp",
  "sql",
  "html",
  "plaintext",
] as const;
export const CodeEditorLanguage = z.enum(CODE_EDITOR_LANGUAGES);
export type CodeEditorLanguage = z.infer<typeof CodeEditorLanguage>;

/** Languages the bot's computer can be asked to run. HTML and plain text have nothing to run. */
export const RUNNABLE_CODE_EDITOR_LANGUAGES: ReadonlySet<CodeEditorLanguage> = new Set([
  "python",
  "javascript",
  "typescript",
  "java",
  "c",
  "cpp",
  "sql",
]);

/** How long a card's program may run on the bot's computer before it is stopped. */
export const CODE_RUN_TIMEOUT_SECONDS = 20;

export const CODE_EDITOR_TITLE_MAX_LENGTH = 80;
export const CODE_EDITOR_INSTRUCTIONS_MAX_LENGTH = 2_000;
/** Kept well under a chat message's limit, so code plus its output always fits in one message. */
export const CODE_EDITOR_CODE_MAX_LENGTH = 50_000;

/** A code editor card in the chat: a bot posts one with code_editor, or a person opens one. */
export const CodeEditorBlock = z.object({
  kind: z.literal("code_editor"),
  /** Names this card, so a person's edits are kept for it and not for another card. */
  id: z.string().min(1).max(100),
  title: z.string().max(CODE_EDITOR_TITLE_MAX_LENGTH),
  language: CodeEditorLanguage,
  /** The starting code. Reset goes back to it. */
  code: z.string().max(CODE_EDITOR_CODE_MAX_LENGTH),
  /** What the bot asks the person to do with the code. */
  instructions: z.string().max(CODE_EDITOR_INSTRUCTIONS_MAX_LENGTH).optional(),
});
export type CodeEditorBlock = z.infer<typeof CodeEditorBlock>;

/** Running code from a card on the bot's computer. Only the person whose chat it is may. */
export const RunCodeInput = z.object({
  botId: Id,
  language: CodeEditorLanguage,
  code: z.string().max(CODE_EDITOR_CODE_MAX_LENGTH),
});
export type RunCodeInput = z.infer<typeof RunCodeInput>;

/**
 * What came of a run. `ran` carries the program's output; every other status says why nothing
 * ran, so the card can say so plainly:
 * - `no_computer`: this bot has no computer.
 * - `not_runnable`: the language has nothing to run (HTML, plain text).
 * - `unsupported_computer`: this kind of computer cannot run a card's code.
 * - `missing_runtime`: the computer does not have the program the language needs (`runtime`).
 * - `unavailable`: the computer could not be started or reached.
 */
export const RunCodeResult = z.discriminatedUnion("status", [
  z.object({
    status: z.literal("ran"),
    stdout: z.string(),
    stderr: z.string(),
    /** Null when the program was stopped before it exited (time or output limit). */
    exitCode: z.number().int().nullable(),
    durationMs: z.number().int().nonnegative(),
    /** It ran past the time limit and was stopped. */
    timedOut: z.boolean(),
    /** It printed more than the card keeps; only the start of its output is shown. */
    truncated: z.boolean(),
  }),
  z.object({ status: z.literal("missing_runtime"), runtime: z.string().max(40) }),
  z.object({
    status: z.enum(["no_computer", "not_runnable", "unsupported_computer", "unavailable"]),
  }),
]);
export type RunCodeResult = z.infer<typeof RunCodeResult>;

/** The info string a Markdown fence uses for each language, so it is highlighted where shown. */
export const CODE_EDITOR_FENCE_LANGUAGE: Record<CodeEditorLanguage, string> = {
  python: "python",
  javascript: "javascript",
  typescript: "typescript",
  java: "java",
  c: "c",
  cpp: "cpp",
  sql: "sql",
  html: "html",
  plaintext: "text",
};

/**
 * Code as a fenced Markdown block. The fence is longer than any run of backticks in the code,
 * so code that itself contains ``` cannot end the block early.
 */
export function fencedCode(code: string, language: CodeEditorLanguage): string {
  const longestRun = Math.max(0, ...(code.match(/`+/g) ?? []).map((run) => run.length));
  const fence = "`".repeat(Math.max(3, longestRun + 1));
  return `${fence}${CODE_EDITOR_FENCE_LANGUAGE[language]}\n${code.replace(/\n$/, "")}\n${fence}`;
}

/** A card as plain Markdown, for surfaces that show it without an editor (the mobile app). */
export function codeEditorBlockMarkdown(block: CodeEditorBlock): string {
  return [
    block.title ? `**${block.title}**` : "",
    block.instructions ?? "",
    fencedCode(block.code, block.language),
  ]
    .filter(Boolean)
    .join("\n\n");
}
