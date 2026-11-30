import { oc } from "@orpc/contract";
import * as z from "zod";
import { Id } from "../ids.js";
import { botId } from "../rpc/inputs.js";
import { ARTIFACT_NAME_MAX_LENGTH } from "../threads/attachments.js";
import { BotSourceSchema } from "./sources.js";

export const sourcesRpc = {
  sources: {
    list: oc.input(botId).output(z.array(BotSourceSchema)),
    /** Stores the file and answers at once; the source is "parsing" until its text is ready. */
    upload: oc
      .input(
        z.object({
          botId: Id,
          name: z
            .string()
            .min(1)
            .max(ARTIFACT_NAME_MAX_LENGTH)
            .refine((name) => name.trim().length > 0),
          mimeType: z.string().min(1),
          contentBase64: z.string().min(1),
        }),
      )
      .output(BotSourceSchema),
    remove: oc
      .input(z.object({ botId: Id, sourceId: Id }))
      .output(z.object({ ok: z.literal(true) })),
  },
};
