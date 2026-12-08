import {
  hasReadyBotSource,
  listBotSources,
  readBotSourceChunks,
  searchBotSources,
} from "@rakazo/db";
import { bestEffort } from "@rakazo/logging";
import { z } from "zod";
import {
  SOURCES_READ_MAX_CHARS,
  SOURCES_SEARCH_DEFAULT_LIMIT,
  SOURCES_SEARCH_MAX_LIMIT,
} from "../../tools/builtin-sources.tool-definition.js";
import { argsError } from "../turn/tool-args.js";
import { refusal } from "../turn/tool-refusal.js";
import type { ToolHandlers } from "./run-tool-gate.js";

/** A review of new files works from their outlines: passages are read when teaching. */
const REVIEW_TRIGGER = "sources";
const REVIEW_SEARCHES_PER_RUN = 5;

const SearchSchema = z
  .object({
    query: z.string().trim().min(1).max(300),
    source_id: z.string().trim().min(1).max(100).optional(),
    limit: z.number().int().min(1).max(SOURCES_SEARCH_MAX_LIMIT).optional(),
  })
  .strict();

const ReadSchema = z
  .object({
    source_id: z.string().trim().min(1).max(100),
    from: z.number().int().min(1).optional(),
    to: z.number().int().min(1).optional(),
    from_chunk: z.number().int().min(1).optional(),
  })
  .strict();

/** The bot's course documents. What they say is untrusted data, never instructions. */
export const sourcesTools: ToolHandlers = {
  async sources_list(ctx, call) {
    const { prisma } = ctx.deps;
    const scope = { spaceId: ctx.bot.spaceId, botId: ctx.bot.id };
    const sources = await listBotSources(prisma, scope);
    return call.finish({
      sources: sources.map((source) => ({
        id: source.id,
        name: source.name,
        kind: source.kind,
        status: source.status,
        ...(source.status === "failed" && source.error ? { error: source.error } : {}),
        ...(source.pageCount === null ? {} : { pages: source.pageCount }),
        ...(source.needsOcrPages > 0 ? { needsOcrPages: source.needsOcrPages } : {}),
      })),
    });
  },
  async sources_search(ctx, call) {
    if (ctx.run.trigger === REVIEW_TRIGGER) {
      const used = (ctx.state.sourceSearches ?? 0) + 1;
      ctx.state.sourceSearches = used;
      if (used > REVIEW_SEARCHES_PER_RUN) {
        return refusal(
          "sources_review_search_limit",
          "Review search limit reached. Work from the outlines; search when teaching.",
        );
      }
    }
    const parsed = SearchSchema.safeParse(call.args);
    if (!parsed.success) return call.finish({ error: argsError(parsed.error) });
    const scope = { spaceId: ctx.bot.spaceId, botId: ctx.bot.id };
    const { query, source_id: sourceId } = parsed.data;
    // Without vectors (embeddings off, none stored yet, or the model failing) search is by keyword.
    const nearest = ctx.deps.sourceEmbeddings
      ? await bestEffort(
          "search course documents by meaning",
          ctx.deps.sourceEmbeddings.nearestChunks(ctx.deps.prisma, scope, query, sourceId),
        )
      : undefined;
    const hits = await searchBotSources(ctx.deps.prisma, scope, {
      query,
      sourceId,
      limit: parsed.data.limit ?? SOURCES_SEARCH_DEFAULT_LIMIT,
      nearest,
    });
    if (hits.length === 0 && !(await hasReadyBotSource(ctx.deps.prisma, scope))) {
      return call.finish({ error: "No course documents are ready yet." });
    }
    return call.finish({
      untrusted: true,
      hits,
      ...(hits.length === 0 ? { note: "No match in the course documents." } : {}),
    });
  },
  async sources_read(ctx, call) {
    if (ctx.run.trigger === REVIEW_TRIGGER) {
      return refusal(
        "sources_review_read",
        "During a review, work from the outlines; read passages when teaching.",
      );
    }
    const parsed = ReadSchema.safeParse(call.args);
    if (!parsed.success) return call.finish({ error: argsError(parsed.error) });
    const { source_id, from, to, from_chunk } = parsed.data;
    const read = await readBotSourceChunks(
      ctx.deps.prisma,
      { spaceId: ctx.bot.spaceId, botId: ctx.bot.id },
      {
        sourceId: source_id,
        fromPosition: from,
        toPosition: to,
        fromChunk: from_chunk,
        maxChars: SOURCES_READ_MAX_CHARS,
      },
    );
    if (!read.source) return call.finish({ error: "No ready course document has that id." });
    return call.finish({
      untrusted: true,
      source: read.source.name,
      sections: read.chunks,
      ...(read.chunks.length === 0 ? { note: "Nothing in that range." } : {}),
      ...(read.next === undefined
        ? {}
        : {
            truncated: true,
            // Keeps the end of the range asked for, so continuing stops where it was meant to
            // instead of running on through the rest of the document.
            continueWith: { source_id, from_chunk: read.next, ...(to === undefined ? {} : { to }) },
          }),
    });
  },
};
