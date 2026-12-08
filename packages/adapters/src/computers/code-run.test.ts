import type { AdapterContext, CommandRequest, ProcessEvent } from "@rakazo/adapter-kit";
import { describe, expect, it, vi } from "vitest";
import { runCodeOnComputer } from "./code-run.js";

const context = {
  operationId: "op-1",
  traceId: "op-1",
  spaceId: "space-1",
  userId: "user-1",
  signal: new AbortController().signal,
} satisfies AdapterContext;

/** A computer whose program check answers `missing` and whose run yields `events`. */
function fakeComputer(
  run: (request: CommandRequest, signal: AbortSignal) => AsyncIterable<ProcessEvent>,
  missing = "",
) {
  const writeFile = vi.fn(async () => undefined);
  const requests: CommandRequest[] = [];
  const sandbox = {
    writeFile,
    async *execute(_computer: unknown, request: CommandRequest, ctx: AdapterContext) {
      requests.push(request);
      if (request.argv.includes("tutorbot-code-check")) {
        if (missing) yield { type: "stdout" as const, data: `${missing}\n` };
        yield { type: "exit" as const, code: 0 };
        return;
      }
      yield* run(request, ctx.signal);
    },
  };
  const target = {
    sandbox,
    computer: {
      id: "computer-1",
      botId: "bot-1",
      kind: "docker" as const,
      providerRef: "ref-1",
    },
    computerMode: "dedicated" as const,
    botId: "bot-1",
    context,
  };
  return { target, writeFile, requests };
}

describe("runCodeOnComputer", () => {
  it("saves the code in its own folder, runs it there and returns what it printed", async () => {
    const { target, writeFile, requests } = fakeComputer(async function* () {
      yield { type: "stdout", data: "hello\n" };
      yield { type: "stderr", data: "warning\n" };
      yield { type: "exit", code: 3 };
    });
    const result = await runCodeOnComputer(target, { language: "python", code: "print('hello')" });
    expect(result).toMatchObject({
      status: "ran",
      stdout: "hello\n",
      stderr: "warning\n",
      exitCode: 3,
      timedOut: false,
      truncated: false,
    });
    const [, file] = writeFile.mock.calls[0] as unknown as [unknown, { path: string }];
    expect(file.path).toMatch(/^\.code-runs\/[\w-]+\/main\.py$/);
    expect(requests[1]?.cwd).toBe(file.path.replace("/main.py", ""));
    expect(requests[1]?.argv.slice(-3)).toEqual(["python", "main.py", "20"]);
  });

  it("says which program is missing instead of running", async () => {
    const run = vi.fn();
    const { target, writeFile } = fakeComputer(run, "node");
    await expect(
      runCodeOnComputer(target, { language: "javascript", code: "console.log(1)" }),
    ).resolves.toEqual({ status: "missing_runtime", runtime: "node" });
    expect(writeFile).not.toHaveBeenCalled();
    expect(run).not.toHaveBeenCalled();
  });

  it("does not run a language with nothing to run", async () => {
    const { target, requests } = fakeComputer(vi.fn());
    await expect(runCodeOnComputer(target, { language: "html", code: "<p>" })).resolves.toEqual({
      status: "not_runnable",
    });
    expect(requests).toEqual([]);
  });

  it("reports a program the computer stopped at the time limit", async () => {
    const { target } = fakeComputer(async function* () {
      yield { type: "exit", code: 124 };
    });
    await expect(
      runCodeOnComputer(target, { language: "python", code: "while True: pass" }),
    ).resolves.toMatchObject({ status: "ran", timedOut: true });
  });

  it("stops waiting on a program that outlives the limit", async () => {
    const { target } = fakeComputer(async function* (_request, signal) {
      yield { type: "stdout", data: "started\n" };
      await new Promise((_, reject) =>
        signal.addEventListener("abort", () => reject(signal.reason)),
      );
    });
    await expect(
      runCodeOnComputer(
        target,
        { language: "python", code: "import time; time.sleep(60)" },
        { timeoutMs: 10, maxOutputChars: 100, graceMs: 10 },
      ),
    ).resolves.toMatchObject({
      status: "ran",
      stdout: "started\n",
      exitCode: null,
      timedOut: true,
    });
  });

  it("keeps only the start of long output and stops a program that prints without end", async () => {
    const { target } = fakeComputer(async function* () {
      for (;;) yield { type: "stdout", data: "x".repeat(10_000) };
    });
    const result = await runCodeOnComputer(
      target,
      { language: "python", code: "while True: print('x')" },
      { timeoutMs: 20_000, maxOutputChars: 50 },
    );
    expect(result).toMatchObject({ status: "ran", exitCode: null, truncated: true });
    expect(result.status === "ran" && result.stdout).toBe("x".repeat(50));
  });

  it("cuts long output between characters, never inside an emoji", async () => {
    const { target } = fakeComputer(async function* () {
      yield { type: "stdout", data: "a\u{1F600}\u{1F600}" };
      yield { type: "exit", code: 0 };
    });
    const result = await runCodeOnComputer(
      target,
      { language: "python", code: "print('a' + 'U0001F600' * 2)" },
      { timeoutMs: 20_000, maxOutputChars: 2 },
    );
    expect(result).toMatchObject({ status: "ran", stdout: "a", truncated: true });
  });
});
