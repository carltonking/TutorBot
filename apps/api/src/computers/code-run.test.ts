import type { CommandRequest, ProcessEvent } from "@rakazo/adapter-kit";
import { CODE_RUN_OUTPUT_MAX_CHARS } from "@rakazo/adapters";
import type { Actor } from "@rakazo/contracts";
import type { PrismaClient } from "@rakazo/db";
import { describe, expect, it, vi } from "vitest";
import type { RouterDeps } from "../router.js";
import { appHandler, handle } from "../router-test-support.js";

const actor = {
  spaceId: "space-1",
  userId: "student-1",
  email: "student@example.test",
  isDeploymentOwner: false,
} satisfies Actor;

const runningComputer = {
  id: "computer-1",
  kind: "docker",
  scope: "dedicated",
  state: "running",
  providerRef: "sandbox-ref-1",
  homeKey: "home-1",
};

/** The API over one bot whose chat belongs to `owner`, and a computer that runs `run`. */
function api(
  run: () => AsyncIterable<ProcessEvent>,
  options: { owner?: string; computer?: typeof runningComputer | null } = {},
) {
  const execute = vi.fn(async function* (_computer: unknown, request: CommandRequest) {
    // The program check finds everything installed.
    if (request.argv.includes("tutorbot-code-check")) yield { type: "exit" as const, code: 0 };
    else yield* run();
  });
  const writeFile = vi.fn(async () => undefined);
  const prisma = {
    bot: {
      findFirst: vi.fn().mockResolvedValue({
        id: "bot-1",
        spaceId: "space-1",
        thread: { id: "thread-1", userId: options.owner ?? actor.userId },
        computer: options.computer === undefined ? runningComputer : options.computer,
      }),
    },
    computer: {
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      findUnique: vi.fn().mockResolvedValue(null),
    },
  } as unknown as PrismaClient;
  const deps = {
    prisma,
    sandbox: { execute, writeFile },
    jobs: { enqueue: vi.fn().mockResolvedValue(undefined) },
    events: {},
    env: { defaultProvider: "fake", defaultModel: "fake-model", sandboxProvider: "docker" },
    dataDir: "/tmp/tutorbot-router-test",
  } as unknown as RouterDeps;
  const runCode = async (input: { language: string; code: string }) => {
    const response = await handle(
      appHandler(deps),
      new Request("http://127.0.0.1/rpc/computer/runCode", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ json: { botId: "bot-1", ...input } }),
      }),
      { prefix: "/rpc", context: { actor } },
    );
    return { status: response.status, body: (await response.json()).json };
  };
  return { runCode, execute, writeFile };
}

describe("computer.runCode", () => {
  it("runs the code on the bot's computer and answers what it printed", async () => {
    const { runCode, writeFile } = api(async function* () {
      yield { type: "stdout", data: "42\n" };
      yield { type: "exit", code: 0 };
    });
    const { status, body } = await runCode({ language: "python", code: "print(6 * 7)" });
    expect(status).toBe(200);
    expect(body).toMatchObject({ status: "ran", stdout: "42\n", exitCode: 0, timedOut: false });
    expect(writeFile).toHaveBeenCalledOnce();
  });

  it("refuses anyone but the person whose chat it is, before touching the computer", async () => {
    const { runCode, execute, writeFile } = api(vi.fn(), { owner: "teacher-1" });
    const { status } = await runCode({ language: "python", code: "print('hi')" });
    expect(status).toBe(403);
    expect(execute).not.toHaveBeenCalled();
    expect(writeFile).not.toHaveBeenCalled();
  });

  it("reports a program stopped at the time limit", async () => {
    const { runCode } = api(async function* () {
      yield { type: "stdout", data: "still going\n" };
      yield { type: "exit", code: 124 };
    });
    const { body } = await runCode({ language: "python", code: "while True: pass" });
    expect(body).toMatchObject({ status: "ran", stdout: "still going\n", timedOut: true });
  });

  it("caps the output it sends back", async () => {
    const { runCode } = api(async function* () {
      yield { type: "stdout", data: "x".repeat(CODE_RUN_OUTPUT_MAX_CHARS + 500) };
      yield { type: "exit", code: 0 };
    });
    const { body } = await runCode({ language: "python", code: "print('x' * 99999)" });
    expect(body).toMatchObject({ status: "ran", truncated: true });
    expect(body.stdout).toHaveLength(CODE_RUN_OUTPUT_MAX_CHARS);
  });

  it("says so when the bot has no computer", async () => {
    const { runCode } = api(vi.fn(), { computer: null });
    const { body } = await runCode({ language: "python", code: "print(1)" });
    expect(body).toEqual({ status: "no_computer" });
  });
});
