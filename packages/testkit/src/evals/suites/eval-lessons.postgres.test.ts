import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { startModelEmulator } from "../../model-emulator.js";
import type { JudgeInput } from "../judge.js";
import { runTrial } from "../runner.js";
import type { ObservedToolCall } from "../tool-calls.js";
import { observeToolCalls } from "../tool-calls.js";
import { LESSONS_EVAL_CASES } from "./lessons.js";

const databaseAvailable = process.env.VERIFY_DATABASE === "1" && Boolean(process.env.DATABASE_URL);
const SUMMARY =
  "You can now use the chain rule, trig functions included. Still shaky: a product around it. Review two products next.";

describe.skipIf(!databaseAvailable)("lessons eval through the product", () => {
  it("talks in a seeded lesson, whose turn sees its title, plan and history", async () => {
    const fixtureKey = "offline-eval-lessons-key";
    const model = await startModelEmulator({
      apiKey: fixtureKey,
      steps: [
        {
          expect(request) {
            const messages = JSON.stringify(request.messages);
            expect(messages).toContain("Title: Chain rule practice");
            expect(messages).toContain("[doing] Chain rule with trig functions");
            expect(messages).toContain("I wasn't sure whether to use the product rule");
            const tools = (request.tools ?? []).map((tool) => tool.function.name);
            expect(tools).toContain("finish_lesson");
            expect(tools).not.toContain("open_lesson");
          },
          response: {
            type: "tool",
            id: "finish",
            name: "finish_lesson",
            arguments: { summary: SUMMARY },
          },
        },
        {
          expect(request) {
            const tool = request.messages.findLast((message) => message.role === "tool");
            expect(JSON.parse(String(tool?.content))).toMatchObject({ ok: true });
          },
          response: { type: "text", text: "Nice work. The summary is in the course chat." },
        },
      ],
    });
    const judged: JudgeInput[] = [];
    const judge = vi.fn(async (input: JudgeInput) => {
      judged.push(input);
      return { pass: true, reason: "Offline fixture verdict" };
    });
    const dataDir = await mkdtemp(path.join(tmpdir(), "rakazo-eval-lessons-"));
    try {
      const { createApp } = await import("@rakazo/api/app");
      const { PiAgentRuntime } = await import("@rakazo/adapters");
      const result = await runTrial(LESSONS_EVAL_CASES.find((c) => c.id === "lessons-finish")!, 1, {
        connection: {
          provider: model.model.provider,
          modelId: model.model.id,
          baseUrl: model.baseUrl,
          apiKey: fixtureKey,
          contextWindow: 160_000,
          maxTokens: 4096,
        },
        timeoutMs: 25_000,
        maxToolCalls: 4,
        judge,
        createApp: async (composio) => {
          const toolCallObservations: ObservedToolCall[] = [];
          const handles = await createApp({
            runtime: observeToolCalls(new PiAgentRuntime(), toolCallObservations, []),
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
            encryptionKey: "offline-eval-lessons-encryption-key",
          });
          return { ...handles, toolCallObservations };
        },
      });
      model.assertComplete();
      expect(result.reason, JSON.stringify(result)).toBe(null);
      expect(result).toMatchObject({ status: "passed", cleanupFailed: false });
      expect(judged[0]?.evidence).toMatchObject({
        toolCalls: [{ tool: "finish_lesson", summary: SUMMARY, result: { ok: true } }],
      });
    } finally {
      await model.close();
      await rm(dataDir, { recursive: true, force: true });
    }
  }, 35_000);
});
