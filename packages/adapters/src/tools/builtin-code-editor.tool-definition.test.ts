import { CODE_EDITOR_LANGUAGES } from "@rakazo/contracts";
import { toolRequiresApproval, toolResultTaintsRun } from "@rakazo/core";
import { describe, expect, it } from "vitest";
import { selectBuiltinToolsForRun } from "../runs/tools/run-tool-selection.js";
import { CODE_EDITOR_TOOL, codeEditorTool } from "./builtin-code-editor.tool-definition.js";
import { partitionTools } from "./builtin-tool-bridge.js";

function offered(options: { trigger?: string; teaching?: boolean; messagingChannelRun?: boolean }) {
  return selectBuiltinToolsForRun({
    graphicalToolsAllowed: false,
    groupId: null,
    trigger: options.trigger ?? "user",
    semanticMemoryEnabled: false,
    messagingChannelRun: options.messagingChannelRun ?? false,
    teaching: options.teaching,
  });
}

describe("code_editor", () => {
  it("takes every language a card can hold, and needs only a title and a language", () => {
    expect(codeEditorTool.inputSchema).toMatchObject({
      properties: { language: { enum: [...CODE_EDITOR_LANGUAGES] } },
      required: ["title", "language"],
    });
  });

  it("is listed with its full schema to tutors and ordinary bots alike", () => {
    for (const teaching of [true, false]) {
      const { listed } = partitionTools(offered({ teaching }));
      expect(
        listed.map((tool) => tool.name),
        `teaching: ${teaching}`,
      ).toContain(CODE_EDITOR_TOOL);
    }
  });

  it("is not offered where nobody could use the card", () => {
    const names = (tools: { name: string }[]) => tools.map((tool) => tool.name);
    expect(names(offered({ trigger: "tickets" }))).not.toContain(CODE_EDITOR_TOOL);
    expect(names(offered({ trigger: "messaging", messagingChannelRun: true }))).not.toContain(
      CODE_EDITOR_TOOL,
    );
  });

  it("posts without asking and brings nothing from outside into the run", () => {
    expect(toolRequiresApproval(CODE_EDITOR_TOOL, false)).toBe(false);
    expect(toolResultTaintsRun(CODE_EDITOR_TOOL)).toBe(false);
  });
});
