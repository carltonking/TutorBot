import type { ConnectorTool } from "@rakazo/adapter-kit";

export const SOURCES_SEARCH_MAX_LIMIT = 20;
export const SOURCES_SEARCH_DEFAULT_LIMIT = 8;
/** Characters of source text one sources_read call returns. */
export const SOURCES_READ_MAX_CHARS = 8_000;

export const sourcesTools: ConnectorTool[] = [
  {
    name: "sources_list",
    description: "List the course documents you teach from.",
    inputSchema: { type: "object", properties: {} },
    readOnly: true,
  },
  {
    name: "sources_search",
    description:
      "Search the course documents for the words of a question. Returns ranked excerpts with source and location.",
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string", minLength: 1, maxLength: 300 },
        source_id: { type: "string", description: "Only this document." },
        limit: { type: "integer", minimum: 1, maximum: SOURCES_SEARCH_MAX_LIMIT },
      },
      required: ["query"],
    },
    readOnly: true,
  },
  {
    name: "sources_read",
    description:
      "Read a course document in order, by page, slide or section number or from a chunk. Long reads stop early and say where to continue.",
    inputSchema: {
      type: "object",
      properties: {
        source_id: { type: "string" },
        from: { type: "integer", minimum: 1 },
        to: { type: "integer", minimum: 1 },
        from_chunk: { type: "integer", minimum: 1 },
      },
      required: ["source_id"],
    },
    readOnly: true,
  },
];
