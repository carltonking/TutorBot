import type { ConnectorTool } from "@rakazo/adapter-kit";
import {
  CODE_EDITOR_CODE_MAX_LENGTH,
  CODE_EDITOR_INSTRUCTIONS_MAX_LENGTH,
  CODE_EDITOR_LANGUAGES,
  CODE_EDITOR_TITLE_MAX_LENGTH,
} from "@rakazo/contracts";

export const CODE_EDITOR_TOOL = "code_editor";

/** Posts an editor card the person can type code in, run, and send back. */
export const codeEditorTool: ConnectorTool = {
  name: CODE_EDITOR_TOOL,
  description:
    "Post a code editor card for the person to write or fix code in. They can run it on your computer and send it back with its output, which arrives as their next message.",
  inputSchema: {
    type: "object",
    properties: {
      title: { type: "string", minLength: 1, maxLength: CODE_EDITOR_TITLE_MAX_LENGTH },
      language: { type: "string", enum: [...CODE_EDITOR_LANGUAGES] },
      code: {
        type: "string",
        maxLength: CODE_EDITOR_CODE_MAX_LENGTH,
        description: "Starting code; empty for a blank editor.",
      },
      instructions: {
        type: "string",
        maxLength: CODE_EDITOR_INSTRUCTIONS_MAX_LENGTH,
        description: "The task, shown above the editor.",
      },
    },
    required: ["title", "language"],
    additionalProperties: false,
  },
};
