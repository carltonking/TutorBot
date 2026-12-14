import type { AgentRunRequest, AgentRuntime } from "@rakazo/adapter-kit";
import { FIND_TOOL, findBuiltinTools, partitionTools } from "@rakazo/adapters";
import { LESSON_TOOL_NAMES, TEACHING_TOOL_NAMES } from "@rakazo/contracts";

/**
 * Tools whose results graders read: a teaching tool's result says what the learner was shown, a
 * lesson tool's whether it opened, reused or finished a lesson.
 */
const RESULT_TOOLS: ReadonlySet<string> = new Set([...TEACHING_TOOL_NAMES, ...LESSON_TOOL_NAMES]);

/**
 * A call through use_tool is recorded as the tool it ran, flagged `viaUseTool`, and `loaded`
 * when an earlier find_tool in the run returned it. A connector tool find_tool found runs as its
 * connector's catalog tool, which counts as loaded after any find_tool. A use_tool that named no
 * runnable tool is recorded as `use_tool`.
 */
export type ObservedToolCall = {
  runId: string;
  executionId?: string;
  name: string;
  args: Record<string, unknown>;
  viaUseTool?: boolean;
  loaded?: boolean;
  /** The call showed the learner a card and paused the run; a refused call shows none. */
  shown?: true;
  /** What a teaching or lesson tool returned to the model. */
  result?: unknown;
};
/** What the model was offered on a run's first call: tool count and serialized definition size. */
export type ObservedToolList = { runId: string; count: number; bytes: number };

export function toolListSize(tools: AgentRunRequest["tools"]): Omit<ObservedToolList, "runId"> {
  const { listed } = partitionTools(tools);
  const definitions = listed.map(({ name, description, inputSchema }) => ({
    name,
    description,
    inputSchema,
  }));
  return { count: listed.length, bytes: Buffer.byteLength(JSON.stringify(definitions)) };
}

/** Records every tool call the model makes, including ones the runtime answers itself (ask_user). */
export function observeToolCalls(
  runtime: AgentRuntime,
  calls: ObservedToolCall[],
  lists: ObservedToolList[],
): AgentRuntime {
  return {
    describe: () => runtime.describe(),
    abort: (id) => runtime.abort(id),
    async *run(request, context) {
      if (!lists.some((list) => list.runId === request.runId))
        lists.push({ runId: request.runId, ...toolListSize(request.tools) });
      const { deferred } = partitionTools(request.tools);
      const deferredNames = new Set(deferred.map((tool) => tool.name));
      const loaded = new Set<string>();
      let searched = false;
      // A call can finish before or after its tool event arrives, so either side attaches it.
      const results = new Map<string, unknown>();
      const execute = request.executeTool;
      const observed: AgentRunRequest = execute
        ? {
            ...request,
            executeTool: async (name, args, executionId, ...rest) => {
              const result = await execute(name, args, executionId, ...rest);
              if (RESULT_TOOLS.has(name)) {
                const call = calls.find((c) => c.executionId === executionId);
                if (call) call.result = structuredClone(result);
                else results.set(executionId, structuredClone(result));
              }
              return result;
            },
          }
        : request;
      for await (const event of runtime.run(observed, context)) {
        if (event.type === "tool") {
          if (event.name === FIND_TOOL) {
            searched = true;
            for (const hit of findBuiltinTools(deferred, event.args)) loaded.add(hit.id);
          }
          const found = deferredNames.has(event.name) ? loaded.has(event.name) : searched;
          calls.push({
            runId: request.runId,
            executionId: event.executionId,
            name: event.name,
            args: structuredClone(event.args),
            ...(event.viaUseTool ? { viaUseTool: true, loaded: found } : {}),
            ...(results.has(event.executionId) ? { result: results.get(event.executionId) } : {}),
          });
        }
        if (event.type === "ask") {
          // A card follows the call that showed it; its id is there only with checkpoints on.
          const asked = event.executionId
            ? calls.find((call) => call.executionId === event.executionId)
            : calls.findLast((call) => call.runId === request.runId);
          if (asked) asked.shown = true;
        }
        yield event;
      }
    },
  };
}
