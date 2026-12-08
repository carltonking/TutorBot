import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { RUN_SCRIPT } from "./code-run.js";

// These run the real run script with bash and python3, the way a computer runs a card's code.
const hasPython = spawnSync("python3", ["--version"]).status === 0;
const hasTimeout = spawnSync("sh", ["-c", "command -v timeout"]).status === 0;
// The clean-up finds the run's processes through /proc, which only Linux has (as the computers do).
const hasProc = existsSync("/proc/self/environ");

const workspaces: string[] = [];
afterEach(() => {
  for (const workspace of workspaces.splice(0)) rmSync(workspace, { recursive: true, force: true });
});

/** Saves `code` as main.py in a fresh run folder and runs the script there, stdin left open. */
function runPython(code: string, seconds = 5) {
  const workspace = mkdtempSync(path.join(tmpdir(), "code-run-"));
  workspaces.push(workspace);
  const folder = path.join(workspace, ".code-runs", "run-1");
  mkdirSync(folder, { recursive: true });
  writeFileSync(path.join(folder, "main.py"), code);
  // stdin stays an open pipe nobody writes to, as some computers hand a command.
  const child = spawn(
    "bash",
    ["-c", RUN_SCRIPT, "tutorbot-code-run", "python", "main.py", String(seconds)],
    {
      cwd: folder,
      stdio: ["pipe", "pipe", "pipe"],
    },
  );
  let stdout = "";
  let stderr = "";
  child.stdout.on("data", (data) => {
    stdout += data;
  });
  child.stderr.on("data", (data) => {
    stderr += data;
  });
  const started = Date.now();
  return new Promise<{ code: number | null; stdout: string; stderr: string; ms: number }>(
    (resolve) => {
      child.on("close", (code) => {
        child.stdin.destroy();
        resolve({ code, stdout, stderr, ms: Date.now() - started });
      });
    },
  ).then((result) => ({ ...result, folder }));
}

describe.skipIf(!hasPython)("the code run script", () => {
  it("ends a program that asks for input at once instead of waiting out the limit", async () => {
    const result = await runPython('name = input("Name? ")\nprint("hi", name)\n', 10);
    expect(result.stderr).toContain("EOFError");
    expect(result.code).toBe(1);
    expect(result.ms).toBeLessThan(5_000);
  });

  it("removes the run folder even when the code made part of it read-only", async () => {
    const result = await runPython(
      'import os\nos.makedirs("locked/inner")\nopen("locked/inner/f", "w").write("x")\nos.chmod("locked", 0o500)\n',
    );
    expect(result.code).toBe(0);
    expect(existsSync(result.folder)).toBe(false);
  });

  it.skipIf(!hasTimeout)(
    "reports a program that ignores the stop at the limit as timed out",
    async () => {
      const result = await runPython(
        "import signal, time\nsignal.signal(signal.SIGTERM, lambda *_: None)\nwhile True: time.sleep(0.1)\n",
        1,
      );
      expect(result.code).toBe(124);
    },
  );

  it.skipIf(!hasProc)(
    "stops a process the code started in its own session when the run ends",
    async () => {
      const result = await runPython(
        'import subprocess\np = subprocess.Popen(["sleep", "60"], start_new_session=True)\nprint(p.pid)\n',
      );
      const pid = Number(result.stdout.trim());
      expect(pid).toBeGreaterThan(0);
      // Signal 0 only asks whether the process is still there.
      expect(() => process.kill(pid, 0)).toThrow();
      // The run's output closed when the program finished, not when the sleep would have.
      expect(result.ms).toBeLessThan(10_000);
    },
  );
});
