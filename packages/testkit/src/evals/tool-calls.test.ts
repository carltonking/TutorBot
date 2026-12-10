import type { AgentRunRequest, AgentRuntime, AgentRuntimeEvent } from "@rakazo/adapter-kit";
import { expect, it } from "vitest";
import type { ObservedToolCall } from "./tool-calls.js";
import { observeToolCalls } from "./tool-calls.js";

it("keeps what a teaching tool returned, whether it finished before or after its event", async () => {
  const runtime = {
    describe: () => ({}),
    abort: () => undefined,
    async *run(request: AgentRunRequest): AsyncGenerator<AgentRuntimeEvent> {
      // Finishes before its event is seen.
      await request.executeTool?.("record_answer", {}, "call-1");
      yield { type: "tool", name: "record_answer", args: {}, executionId: "call-1" };
      // Finishes after.
      yield { type: "tool", name: "quiz", args: {}, executionId: "call-2" };
      await request.executeTool?.("quiz", {}, "call-2");
      yield { type: "tool", name: "read_file", args: {}, executionId: "call-3" };
      await request.executeTool?.("read_file", {}, "call-3");
    },
  } as unknown as AgentRuntime;
  const calls: ObservedToolCall[] = [];
  const request = {
    runId: "run-1",
    tools: [],
    executeTool: async (name: string) => ({ ok: true, from: name }),
  } as unknown as AgentRunRequest;

  for await (const _event of observeToolCalls(runtime, calls, []).run(request, {} as never)) {
    // Drain.
  }

  expect(calls.map((call) => call.result)).toEqual([
    { ok: true, from: "record_answer" },
    { ok: true, from: "quiz" },
    undefined,
  ]);
});
