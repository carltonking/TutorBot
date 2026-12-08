import { randomUUID } from "node:crypto";
import type { AdapterContext, ComputerRef, SandboxProvider } from "@rakazo/adapter-kit";
import type { CodeEditorLanguage, ComputerMode, RunCodeResult } from "@rakazo/contracts";
import { CODE_RUN_TIMEOUT_SECONDS } from "@rakazo/contracts";
import { deadlineSignal } from "@rakazo/core";
import { resolveBotWorkspaceCwd, resolveBotWorkspacePath } from "./screens/computer-support.js";

/** How long a card's program may run before it is stopped. */
export const CODE_RUN_TIMEOUT_MS = CODE_RUN_TIMEOUT_SECONDS * 1000;
/** How much of each output stream the card is sent; the rest is cut. */
export const CODE_RUN_OUTPUT_MAX_CHARS = 16_000;
/** Past this much output the program is stopped, so an endless print loop ends early. */
const CODE_RUN_READ_MAX_CHARS = 1_000_000;
/** Time for the computer to stop the program itself before the server stops waiting. */
const CODE_RUN_GRACE_MS = 5_000;

/** Each card's code runs in its own folder under the bot's workspace, removed when it ends. */
const CODE_RUN_PARENT = ".code-runs";

/** How each language runs: the file the code is saved as and the programs it needs. */
const RUNNERS: Partial<Record<CodeEditorLanguage, { file: string; needs: string[] }>> = {
  python: { file: "main.py", needs: ["python3"] },
  javascript: { file: "main.js", needs: ["node"] },
  // TypeScript is compiled with tsc first: the image's Node 20 cannot run .ts files itself.
  typescript: { file: "main.ts", needs: ["tsc", "node"] },
  java: { file: "Main.java", needs: ["java"] },
  c: { file: "main.c", needs: ["cc"] },
  cpp: { file: "main.cpp", needs: ["c++"] },
  sql: { file: "main.sql", needs: ["sqlite3"] },
};

/** Prints the name of each program in its arguments that is not installed. */
const MISSING_PROGRAMS =
  'for program in "$@"; do command -v "$program" >/dev/null 2>&1 || echo "$program"; done';

/**
 * Runs the saved file for its language, then cleans up. Arguments: language, file, seconds allowed.
 *
 * - Input is closed: a program that asks for input (Python's input(), Java's Scanner, C's scanf)
 *   gets "end of input" at once instead of waiting on a keyboard nobody is at until the limit.
 * - `timeout` (from coreutils) stops the program at the limit and exits 124; where it is missing,
 *   the server's own wait still ends the run. The seconds are one budget for the whole run, so a
 *   slow compile leaves less time for the program instead of doubling the limit. 137 means
 *   `timeout` had to force-stop a program that ignored the polite stop: that is a time-out too.
 * - Every process the run starts carries a mark (TUTORBOT_CODE_RUN) in its environment, which it
 *   keeps even when it leaves the program's process group (a daemon, a detached subprocess).
 *   At the end every marked process is stopped, so nothing the code started keeps running after
 *   the run, or keeps the output open and makes the run look like it never finished. The mark is
 *   read with bash built-ins only, which need no new process: a fork bomb can't block the clean-up.
 * - The folder is removed even when the code made parts of it read-only.
 */
export const RUN_SCRIPT = `
lang="$1"; file="$2"; seconds="$3"
exec </dev/null
run_dir="$PWD"
export TUTORBOT_CODE_RUN="\${run_dir##*/}"
stop_run_processes() {
  for proc in /proc/[0-9]*; do
    pid="\${proc#/proc/}"
    [ "$pid" = "$$" ] && continue
    while IFS= read -r -d '' entry; do
      if [ "$entry" = "TUTORBOT_CODE_RUN=$TUTORBOT_CODE_RUN" ]; then kill -9 "$pid" 2>/dev/null; break; fi
    done 2>/dev/null < "$proc/environ"
  done
}
finish() {
  status=$?
  if [ "$status" = 137 ] && [ "$SECONDS" -ge "$seconds" ]; then status=124; fi
  stop_run_processes; stop_run_processes
  cd .. && { chmod -R u+rwx "$run_dir" 2>/dev/null; rm -rf "$run_dir"; }
  exit "$status"
}
trap finish EXIT
limit() {
  left=$(( seconds - SECONDS ))
  if [ "$left" -le 0 ]; then exit 124; fi
  if command -v timeout >/dev/null 2>&1; then timeout -k 2 "$left" "$@"; else "$@"; fi
}
case "$lang" in
  python) limit python3 "$file" ;;
  javascript) limit node "$file" ;;
  typescript) limit tsc --target es2022 --module commonjs --outDir out "$file" && limit node out/main.js ;;
  java) limit java "$file" ;;
  c) limit cc -O0 -o main "$file" -lm && limit ./main ;;
  cpp) limit c++ -O0 -o main "$file" && limit ./main ;;
  sql) limit sqlite3 -bail -header -column :memory: < "$file" ;;
  *) echo "cannot run $lang" >&2; exit 2 ;;
esac
`;

export function canRunLanguage(language: CodeEditorLanguage): boolean {
  return Boolean(RUNNERS[language]);
}

type CodeRunTarget = {
  sandbox: Pick<SandboxProvider, "execute" | "writeFile">;
  computer: ComputerRef;
  computerMode: ComputerMode;
  botId: string;
  context: AdapterContext;
};

/** Collects one output stream, keeping only its first `max` characters. */
function outputStream(max: number) {
  let text = "";
  let cut = false;
  return {
    add(data: string) {
      if (text.length + data.length <= max) text += data;
      else {
        let kept = data.slice(0, Math.max(0, max - text.length));
        // Don't keep half of an emoji or other character made of two UTF-16 units: a lone half
        // shows as a broken character and is not valid text to send on to the tutor.
        if (/[\uD800-\uDBFF]$/.test(kept)) kept = kept.slice(0, -1);
        text += kept;
        cut = true;
      }
    },
    get text() {
      return text;
    },
    get cut() {
      return cut;
    },
  };
}

async function missingPrograms(target: CodeRunTarget, programs: string[]): Promise<string[]> {
  let stdout = "";
  for await (const event of target.sandbox.execute(
    target.computer,
    { argv: ["bash", "-c", MISSING_PROGRAMS, "tutorbot-code-check", ...programs] },
    target.context,
  )) {
    if (event.type === "stdout") stdout += event.data;
  }
  return stdout.split("\n").filter(Boolean);
}

/**
 * Runs a code editor card's code on the bot's computer, the way the bot's own write_file and shell
 * tools do: the code is saved as a file in the bot's workspace, then run there. The program gets
 * `timeoutMs` and its output is cut at `maxOutputChars` per stream.
 */
export async function runCodeOnComputer(
  target: CodeRunTarget,
  input: { language: CodeEditorLanguage; code: string },
  limits: { timeoutMs: number; maxOutputChars: number; graceMs?: number } = {
    timeoutMs: CODE_RUN_TIMEOUT_MS,
    maxOutputChars: CODE_RUN_OUTPUT_MAX_CHARS,
  },
): Promise<RunCodeResult> {
  const runner = RUNNERS[input.language];
  if (!runner) return { status: "not_runnable" };
  const [missing] = await missingPrograms(target, runner.needs);
  if (missing) return { status: "missing_runtime", runtime: missing };
  const folder = `${CODE_RUN_PARENT}/${randomUUID()}`;
  await target.sandbox.writeFile(
    target.computer,
    {
      path: resolveBotWorkspacePath(target.computerMode, target.botId, `${folder}/${runner.file}`),
      content: new TextEncoder().encode(input.code),
    },
    target.context,
  );
  const stdout = outputStream(limits.maxOutputChars);
  const stderr = outputStream(limits.maxOutputChars);
  // The computer stops the program at the limit; this stops waiting on one that never answers.
  const waitMs = limits.timeoutMs + (limits.graceMs ?? CODE_RUN_GRACE_MS);
  const signal = deadlineSignal(waitMs, target.context.signal);
  const started = Date.now();
  let exitCode: number | null = null;
  let read = 0;
  let stoppedForOutput = false;
  let stoppedWaiting = false;
  try {
    for await (const event of target.sandbox.execute(
      target.computer,
      {
        argv: [
          "bash",
          "-c",
          RUN_SCRIPT,
          "tutorbot-code-run",
          input.language,
          runner.file,
          String(Math.ceil(limits.timeoutMs / 1000)),
        ],
        cwd: resolveBotWorkspaceCwd(target.computerMode, target.botId, folder),
        timeoutMs: waitMs,
      },
      { ...target.context, signal },
    )) {
      if (event.type === "exit") {
        exitCode = event.code;
        continue;
      }
      (event.type === "stdout" ? stdout : stderr).add(event.data);
      read += event.data.length;
      if (read > CODE_RUN_READ_MAX_CHARS) {
        // Leaving the loop ends the command, as the shell tool's stop does.
        stoppedForOutput = true;
        break;
      }
    }
  } catch (error) {
    // Only our own wait running out is expected here; anything else is a real failure.
    if (!signal.aborted || target.context.signal.aborted) throw error;
    stoppedWaiting = true;
  }
  const timedOut = stoppedWaiting || exitCode === 124;
  return {
    status: "ran",
    stdout: stdout.text,
    stderr: stderr.text,
    exitCode: stoppedForOutput || stoppedWaiting ? null : exitCode,
    durationMs: Date.now() - started,
    timedOut,
    truncated: stoppedForOutput || stdout.cut || stderr.cut,
  };
}
