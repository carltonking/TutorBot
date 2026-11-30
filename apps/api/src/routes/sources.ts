import { SOURCE_MAX_BYTES } from "@rakazo/contracts";
import { AttachmentValidationError, ClientError } from "@rakazo/core";
import { listSources, removeSource, uploadSource } from "../content/sources.js";
import type { RouterContext } from "./context.js";

export function sourcesRoutes(ctx: RouterContext) {
  const { deps, repos, authed } = ctx;
  const sourceDeps = {
    prisma: deps.prisma,
    artifacts: deps.artifacts,
    jobs: deps.jobs,
    events: deps.events,
  };
  return {
    sources: {
      list: authed.sources.list.handler(async ({ context, input }) => {
        await repos.getBot(context.actor, input.botId);
        return listSources(sourceDeps, context.actor, input.botId);
      }),
      upload: authed.sources.upload.handler(async ({ context, input }) => {
        const bot = await repos.getBot(context.actor, input.botId);
        try {
          return await uploadSource(
            {
              ...sourceDeps,
              maxSourceUploadSizeBytes: deps.env.maxSourceUploadSizeBytes ?? SOURCE_MAX_BYTES,
            },
            context.actor,
            { ...input, botId: bot.id },
          );
        } catch (error) {
          if (error instanceof AttachmentValidationError) {
            throw new ClientError("BAD_REQUEST", error.message);
          }
          throw error;
        }
      }),
      remove: authed.sources.remove.handler(async ({ context, input }) => {
        await repos.getBot(context.actor, input.botId, { includeArchived: true });
        return removeSource(sourceDeps, context.actor, input);
      }),
    },
  };
}
