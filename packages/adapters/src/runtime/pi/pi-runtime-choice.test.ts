import type { AgentRuntimeEvent, ConnectorTool } from "@rakazo/adapter-kit";
import { beforeEach, describe, expect, it, vi } from "vitest";

const fakeAgentState = vi.hoisted(() => ({
  question: "Which city should I use?" as string,
  options: ["Berlin", "Seoul", "Toronto"],
  detail: undefined as string | undefined,
  toolName: "ask_user",
  extra: {} as Record<string, unknown>,
  result: undefined as unknown,
  tools: [] as Array<{
    name: string;
    prepareArguments?: (args: unknown) => Record<string, unknown>;
    execute: (toolCallId: string, params: Record<string, unknown>) => Promise<unknown>;
  }>,
}));

vi.mock("@earendil-works/pi-agent-core", () => ({
  Agent: class {
    state = { errorMessage: undefined, messages: [] };
    private readonly tools: typeof fakeAgentState.tools;

    constructor(options: { initialState: { tools: typeof fakeAgentState.tools } }) {
      this.tools = options.initialState.tools;
      fakeAgentState.tools = this.tools;
    }

    subscribe(_listener: unknown) {}

    async prompt() {
      const askUser = this.tools.find((tool) => tool.name === fakeAgentState.toolName);
      if (!askUser) throw new Error(`${fakeAgentState.toolName} tool missing`);
      // The real agent prepares the model's arguments before executing them.
      const raw = {
        question: fakeAgentState.question,
        options: fakeAgentState.options,
        ...(fakeAgentState.detail === undefined ? {} : { detail: fakeAgentState.detail }),
        ...fakeAgentState.extra,
      };
      const args = askUser.prepareArguments?.(raw) ?? raw;
      fakeAgentState.result = await askUser.execute("call-choice-1", args);
    }

    async waitForIdle() {}

    abort() {}
  },
}));

vi.mock("@earendil-works/pi-ai/providers/all", () => ({
  builtinModels: () => ({
    getModel: (_provider: string, modelId: string) =>
      modelId === "choice-pi-model" ? { provider: "test", id: modelId } : undefined,
    streamSimple: () => {
      throw new Error("the fake agent must not call a provider");
    },
  }),
}));

vi.mock("./models/pi-local-provider.js", () => ({
  registerLocalProvider: (models: unknown) => models,
}));

vi.mock("./models/pi-openai-compatible-provider.js", () => ({
  OPENAI_COMPATIBLE_PROVIDER_ID: "openai-compatible",
  registerOpenAiCompatibleCatalog: (models: unknown) => models,
  registerOpenAiCompatibleRuntime: (models: unknown) => models,
}));

import { QUIZ_EXPLAIN_FIRST_ACTION_ID } from "@rakazo/contracts";
import { teachingTools } from "../../tools/builtin-teaching.tool-definition.js";
import { PiAgentRuntime } from "./pi-runtime.js";

const choiceTool: ConnectorTool = {
  name: "ask_user",
  description: "Ask a short multiple-choice question",
  inputSchema: {
    type: "object",
    properties: {
      question: { type: "string" },
      options: { type: "array", items: { type: "string" } },
    },
    required: ["question", "options"],
  },
};

const runContext = {
  operationId: "choice-pi",
  traceId: "choice-pi",
  spaceId: "space",
  userId: "user",
  signal: new AbortController().signal,
};

const runRequest = {
  botId: "bot",
  threadId: "thread",
  runId: "run",
  prompt: "ask me which city to use",
  instructions: "Use ask_user for a short list of options.",
  history: [],
  tools: [choiceTool],
  model: { provider: "test", id: "choice-pi-model" },
};

describe("Pi choice asks", () => {
  beforeEach(() => {
    fakeAgentState.tools = [];
    fakeAgentState.options = ["Berlin", "Seoul", "Toronto"];
    fakeAgentState.detail = undefined;
    fakeAgentState.question = "Which city should I use?";
    fakeAgentState.toolName = "ask_user";
    fakeAgentState.extra = {};
  });

  it("emits a tappable ask and stops without a finished-work fallback", async () => {
    const runtime = new PiAgentRuntime();
    const events: AgentRuntimeEvent[] = [];

    for await (const event of runtime.run(runRequest, runContext)) events.push(event);

    expect(events).toContainEqual({
      type: "ask",
      text: "Which city should I use?",
      actions: [
        { id: "choice-1", label: "Berlin" },
        { id: "choice-2", label: "Seoul" },
        { id: "choice-3", label: "Toronto" },
      ],
    });
    expect(
      events.some((event) => event.type === "text" && event.text.includes("I finished the work.")),
    ).toBe(false);
  });

  it("carries the content the user is deciding on as the ask's detail", async () => {
    fakeAgentState.detail = "To: person@example.test\nSubject: Hello\n\nThe draft body.";
    const runtime = new PiAgentRuntime();
    const events: AgentRuntimeEvent[] = [];

    for await (const event of runtime.run(runRequest, runContext)) events.push(event);

    expect(events).toContainEqual({
      type: "ask",
      text: "Which city should I use?",
      detail: "To: person@example.test\nSubject: Hello\n\nThe draft body.",
      actions: [
        { id: "choice-1", label: "Berlin" },
        { id: "choice-2", label: "Seoul" },
        { id: "choice-3", label: "Toronto" },
      ],
    });
  });

  it("rejects a blank question instead of posting a card nobody can answer", async () => {
    fakeAgentState.question = " ";
    fakeAgentState.options = ["ok", "ok2"];
    const runtime = new PiAgentRuntime();
    const events: AgentRuntimeEvent[] = [];

    await expect(async () => {
      for await (const event of runtime.run(runRequest, runContext)) events.push(event);
    }).rejects.toThrow("reply exactly NO_RESPONSE instead");
    expect(events.some((event) => event.type === "ask")).toBe(false);
  });

  it("rejects an empty choice set before emitting an ask", async () => {
    fakeAgentState.options = [];
    const runtime = new PiAgentRuntime();
    const events: AgentRuntimeEvent[] = [];

    await expect(async () => {
      for await (const event of runtime.run(runRequest, runContext)) events.push(event);
    }).rejects.toThrow("ask_user requires two to four unique, non-empty options");
    expect(events.some((event) => event.type === "ask")).toBe(false);
  });

  it("shows a quiz card with its options and never its answer key", async () => {
    fakeAgentState.toolName = "quiz";
    fakeAgentState.question = "What is two plus two?";
    fakeAgentState.options = ["Three", "Four"];
    fakeAgentState.extra = {
      concept: "Sums",
      purpose: "practice",
      correct_option: "Four",
      explanation: "Adding two and two gives four.",
    };
    const gated: Array<Record<string, unknown>> = [];
    const runtime = new PiAgentRuntime();
    const events: AgentRuntimeEvent[] = [];
    const request = {
      ...runRequest,
      tools: teachingTools,
      executeTool: async (_name: string, args: Record<string, unknown>) => {
        gated.push(args);
        return { ok: true };
      },
    };

    for await (const event of runtime.run(request, runContext)) events.push(event);

    expect(gated[0]).toMatchObject({ correct_option: "Four" });
    expect(events.filter((event) => event.type === "ask")).toEqual([
      {
        type: "ask",
        text: "What is two plus two?",
        actions: [
          { id: "choice-1", label: "Three" },
          { id: "choice-2", label: "Four" },
          { id: QUIZ_EXPLAIN_FIRST_ACTION_ID, label: "Explain this first" },
        ],
      },
    ]);
    // The call itself, with its key, stays in the run's server-side tool history.
    const shown = events.filter((event) => event.type !== "tool");
    expect(JSON.stringify(shown)).not.toContain("Adding two and two");
  });

  it("shows no card for a quiz the gate holds back, and hands the hold to the model", async () => {
    fakeAgentState.toolName = "quiz";
    fakeAgentState.options = ["Three", "Four"];
    fakeAgentState.extra = { concept: "Sums", purpose: "practice", correct_option: "Four" };
    const held = { ok: false, held: "Write to them about their answer first." };
    const request = { ...runRequest, tools: teachingTools, executeTool: async () => held };
    const events: AgentRuntimeEvent[] = [];

    for await (const event of new PiAgentRuntime().run(request, runContext)) events.push(event);

    expect(events.some((event) => event.type === "ask")).toBe(false);
    expect(fakeAgentState.result).toMatchObject({ details: held });
  });
});
