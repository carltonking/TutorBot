import type { CodeEditorBlock } from "@rakazo/contracts";
import {
  CODE_EDITOR_CODE_MAX_LENGTH,
  CODE_EDITOR_INSTRUCTIONS_MAX_LENGTH,
  CODE_EDITOR_TITLE_MAX_LENGTH,
  CodeEditorLanguage,
} from "@rakazo/contracts";
import { z } from "zod";
import { CODE_EDITOR_TOOL } from "../../tools/builtin-code-editor.tool-definition.js";
import { publishMessage } from "../assembly/run-messages.js";
import { argsError } from "../turn/tool-args.js";
import type { ToolHandlers } from "./run-tool-gate.js";

const CodeEditorArgs = z.object({
  title: z.string().trim().min(1).max(CODE_EDITOR_TITLE_MAX_LENGTH),
  language: CodeEditorLanguage,
  code: z.string().max(CODE_EDITOR_CODE_MAX_LENGTH).default(""),
  instructions: z.string().trim().max(CODE_EDITOR_INSTRUCTIONS_MAX_LENGTH).optional(),
});

export const codeEditorTools: ToolHandlers = {
  /** Posts the card as its own bot message, the way render_plot posts a chart. */
  async [CODE_EDITOR_TOOL](ctx, call) {
    const parsed = CodeEditorArgs.safeParse(call.args);
    if (!parsed.success) return call.finish({ error: argsError(parsed.error) });
    const { title, language, code, instructions } = parsed.data;
    const block: CodeEditorBlock = {
      kind: "code_editor",
      // The call's id names the card, so the person's edits are kept for this card only.
      id: call.executionId,
      title,
      language,
      code,
      ...(instructions ? { instructions } : {}),
    };
    const posted = await publishMessage(ctx.deps, ctx.run, "bot", [block]);
    // A ticket run posts no cards (see publishMessage); it is not offered this tool either.
    if (!posted) return call.finish({ error: "The editor card cannot be shown in this run." });
    return call.finish({
      ok: true,
      note: "The card is in the chat. When they send it, their code and its output arrive as their next message.",
    });
  },
};
