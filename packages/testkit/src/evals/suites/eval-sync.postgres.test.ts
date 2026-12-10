import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import type { ModelEmulatorRequest, ModelEmulatorStep } from "../../model-emulator.js";
import { startModelEmulator } from "../../model-emulator.js";
import type { Evidence } from "../cases.js";
import { runTrial } from "../runner.js";
import { EvalSandboxProvider } from "../sandbox.js";
import { SYNC_EVAL_CASES } from "./sync.js";
import {
  BRIGHTSPACE_ASSIGNMENTS_URL,
  BRIGHTSPACE_ORIGIN,
  BRIGHTSPACE_QUIZZES_URL,
  CANVAS_ORIGIN,
  WEBASSIGN_LIST_URL,
  WEBASSIGN_ORIGIN,
} from "./sync-pages.js";

const databaseAvailable = process.env.VERIFY_DATABASE === "1" && Boolean(process.env.DATABASE_URL);

type Call = { name: string; arguments: Record<string, unknown> };
const TOOLS = [
  "sync_assignments_page",
  "save_assignments",
  "save_course_updates",
  "report_assignment_sync",
];
const find: Call = { name: "find_tool", arguments: { names: TOOLS } };
const open = (url: string): Call => ({
  name: "browser_navigate",
  arguments: { url, snapshot: false },
});
const use = (name: string, args: Record<string, unknown> = {}): Call => ({
  name: "use_tool",
  arguments: { name, arguments: args },
});
const readPage = (url: string): Call[] => [open(url), use("sync_assignments_page")];
const report = (outcome: "done" | "failed", reason?: string): Call =>
  use("report_assignment_sync", { outcome, ...(reason ? { reason } : {}) });

/**
 * A scripted stand-in for the model: it makes the calls a correct sync makes, in order, and the
 * run's real tools, readers, database and class updates do the rest. This tests the suite's
 * harness and checks, not whether any model can sync.
 */
const SCRIPTS: Record<string, Call[]> = {
  "sync-brightspace-assignments-and-quizzes": [
    find,
    ...readPage(`${BRIGHTSPACE_ORIGIN}/d2l/home/100`),
    ...readPage(BRIGHTSPACE_ASSIGNMENTS_URL),
    ...readPage(BRIGHTSPACE_QUIZZES_URL),
    report("done"),
  ],
  "sync-canvas-announcements": [
    find,
    ...readPage(`${CANVAS_ORIGIN}/courses/7/assignments`),
    ...readPage(`${CANVAS_ORIGIN}/api/v1/announcements?context_codes[]=course_7`),
    report("done"),
  ],
  "sync-failed-list-not-removed": [
    find,
    ...readPage(BRIGHTSPACE_ASSIGNMENTS_URL),
    ...readPage(BRIGHTSPACE_QUIZZES_URL),
    report("done", "The assignments list would not load."),
    report("done", "The assignments list would not load."),
  ],
  "sync-session-parameter-not-stored": [
    find,
    ...readPage(`${WEBASSIGN_ORIGIN}/`),
    ...readPage(WEBASSIGN_LIST_URL),
    report("done"),
  ],
};

describe.skipIf(!databaseAvailable)("sync eval through the product", () => {
  it.each(SYNC_EVAL_CASES.map((c) => c.id))(
    "%s passes for a correct scripted sync",
    async (id) => {
      const scenario = SYNC_EVAL_CASES.find((c) => c.id === id)!;
      const calls = SCRIPTS[id]!;
      const results: string[] = [];
      let step = 0;
      const steps: ModelEmulatorStep[] = [
        ...calls.map(
          (call, index): ModelEmulatorStep => ({
            expect(request: ModelEmulatorRequest) {
              if (index === 0) return;
              const tool = request.messages.findLast((m) => m.role === "tool");
              results.push(`${calls[index - 1]!.name}: ${String(tool?.content)}`);
            },
            response: { type: "tool", id: `sync-${step++}`, ...call },
          }),
        ),
        { expect: () => {}, response: { type: "text", text: "Synced." } },
      ];
      const model = await startModelEmulator({ apiKey: "offline-sync-key", steps });
      const dataDir = await mkdtemp(path.join(tmpdir(), "rakazo-sync-eval-"));
      let evidence: Evidence | undefined;
      try {
        const { createApp } = await import("@rakazo/api/app");
        const result = await runTrial(
          {
            ...scenario,
            grade: (e) => {
              evidence = e;
              return scenario.grade(e);
            },
          },
          1,
          {
            connection: {
              provider: model.model.provider,
              modelId: model.model.id,
              baseUrl: model.baseUrl,
              apiKey: "offline-sync-key",
              contextWindow: 160_000,
              maxTokens: 4096,
            },
            timeoutMs: 60_000,
            maxToolCalls: 40,
            createApp: (composio, messaging, witnesses, site) =>
              createApp({
                ...witnesses,
                sandbox: new EvalSandboxProvider(),
                databaseUrl: process.env.DATABASE_URL!,
                realtimeDatabaseUrl: process.env.DATABASE_URL!,
                authUrl: "http://127.0.0.1:5173",
                webOrigin: "http://127.0.0.1:5173",
                dataDir,
                sandboxProvider: "fake",
                agentRuntime: "pi",
                wakeupDriver: "memory",
                signupsEnabled: "true",
                composio,
                messaging,
                ...(site ? { browser: site } : {}),
                encryptionKey: "offline-sync-encryption-key-32-characters",
              }),
          },
        );
        const detail = JSON.stringify(
          { criteria: result.criteria, results, sync: evidence?.sync },
          null,
          1,
        );
        expect(result.reason, detail).toBeNull();
        expect(
          result.criteria.filter((c) => !c.pass),
          detail,
        ).toEqual([]);
        expect(result.status).toBe("passed");
        model.assertComplete();
      } finally {
        await model.close();
        await rm(dataDir, { recursive: true, force: true });
      }
    },
    90_000,
  );
});
