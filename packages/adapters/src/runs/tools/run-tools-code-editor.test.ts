import type { MessageBlock } from "@rakazo/contracts";
import { describe, expect, it, vi } from "vitest";
import { codeEditorTools } from "./run-tools-code-editor.js";

function fakeRun(trigger = "user") {
  const messages: MessageBlock[][] = [];
  const tx = {
    $executeRaw: vi.fn(async () => 1),
    $queryRaw: async () => [],
    thread: {
      update: async () => ({ nextMessageSeq: 2, nextEventSeq: 2, spaceId: "space-1" }),
    },
    run: { findUnique: async () => ({ status: "running", firstResponseAt: new Date() }) },
    message: {
      create: async ({ data }: { data: { blocks: MessageBlock[] } }) => {
        messages.push(data.blocks);
        return { id: "message-1" };
      },
    },
    event: { create: async () => ({ seq: 1 }) },
  };
  const ctx = {
    deps: {
      events: { notify: async () => {} },
      prisma: { $transaction: async (work: (client: typeof tx) => Promise<unknown>) => work(tx) },
    },
    run: { id: "run-1", spaceId: "space-1", botId: "bot-1", threadId: "thread-1", trigger },
  };
  const call = (args: Record<string, unknown>) =>
    codeEditorTools.code_editor!(
      ctx as never,
      {
        name: "code_editor",
        args,
        executionId: "call-1",
        finish: async (result: unknown) => result,
      } as never,
    );
  return { call, messages };
}

describe("code_editor handler", () => {
  it("posts the card as its own message, named by the call", async () => {
    const { call, messages } = fakeRun();
    await expect(
      call({
        title: " Fix the loop ",
        language: "python",
        code: "for i in range(3)\n    print(i)",
        instructions: "Make it print 0, 1 and 2.",
      }),
    ).resolves.toMatchObject({ ok: true });
    expect(messages).toEqual([
      [
        {
          kind: "code_editor",
          id: "call-1",
          title: "Fix the loop",
          language: "python",
          code: "for i in range(3)\n    print(i)",
          instructions: "Make it print 0, 1 and 2.",
        },
      ],
    ]);
  });

  it("opens a blank editor when no starting code is given", async () => {
    const { call, messages } = fakeRun();
    await call({ title: "Your turn", language: "sql" });
    expect(messages[0]).toEqual([
      { kind: "code_editor", id: "call-1", title: "Your turn", language: "sql", code: "" },
    ]);
  });

  it("refuses a language the card does not have, without posting", async () => {
    const { call, messages } = fakeRun();
    await expect(call({ title: "Ruby", language: "ruby" })).resolves.toHaveProperty("error");
    expect(messages).toEqual([]);
  });

  it("says so when the run cannot show a card", async () => {
    const { call, messages } = fakeRun("tickets");
    await expect(call({ title: "Later", language: "python" })).resolves.toHaveProperty("error");
    expect(messages).toEqual([]);
  });
});
