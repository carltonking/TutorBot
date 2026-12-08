import type { CodeEditorLanguage, RunCodeResult } from "@rakazo/contracts";
import { fencedCode } from "@rakazo/contracts";

type RanResult = Extract<RunCodeResult, { status: "ran" }>;

/** The words around the code, in the person's language. */
export type CodeMessageLabels = {
  /** The line before the code, naming the card. */
  intro: (title: string) => string;
  output: string;
  errors: string;
  exitCode: (code: number) => string;
  timedOut: string;
  truncated: string;
};

/**
 * What "Send to tutor" posts: the code as a fenced block in its language and, when the person ran
 * this same code, what it printed. Output of an earlier version is left out, since it would not
 * match the code the tutor reads.
 */
export function codeEditorMessage(
  input: {
    title: string;
    language: CodeEditorLanguage;
    code: string;
    lastRun?: { code: string; result: RanResult } | null;
  },
  labels: CodeMessageLabels,
): string {
  const parts = [
    input.title ? labels.intro(input.title) : "",
    fencedCode(input.code, input.language),
  ];
  const run = input.lastRun?.code === input.code ? input.lastRun.result : null;
  if (run) {
    const notes = [
      run.timedOut ? labels.timedOut : run.exitCode === null ? "" : labels.exitCode(run.exitCode),
      run.truncated ? labels.truncated : "",
    ].filter(Boolean);
    parts.push(`${labels.output}${notes.length ? ` (${notes.join(", ")})` : ""}:`);
    if (run.stdout) parts.push(fencedCode(run.stdout, "plaintext"));
    if (run.stderr) parts.push(`${labels.errors}:`, fencedCode(run.stderr, "plaintext"));
  }
  return parts.filter(Boolean).join("\n\n");
}
