import * as z from "zod";
import { Id } from "../ids.js";

export const BOT_SOURCE_KINDS = ["pdf", "pptx", "docx", "html", "text", "image"] as const;
export const BotSourceKindSchema = z.enum(BOT_SOURCE_KINDS);
export type BotSourceKind = z.infer<typeof BotSourceKindSchema>;

export const BotSourceStatusSchema = z.enum(["parsing", "ready", "failed"]);

/** Course documents are larger than chat files; MAX_SOURCE_UPLOAD_MB overrides this. */
export const SOURCE_MAX_BYTES = 100 * 1024 * 1024;

/** File extensions a source can be read from; images are stored but not read yet. */
export const SOURCE_READABLE_EXTENSIONS = [
  "pdf",
  "pptx",
  "docx",
  "html",
  "htm",
  "txt",
  "md",
  "markdown",
  "csv",
] as const;

/**
 * The most files a linked folder lists, so a picked home folder can't walk the whole disk. A
 * listing this long may be cut short, so a file missing from it is not taken as deleted.
 */
export const SOURCE_FOLDER_MAX_FILES = 2000;

export const BotSourceSchema = z.object({
  id: Id,
  botId: Id,
  name: z.string(),
  kind: BotSourceKindSchema,
  status: BotSourceStatusSchema,
  error: z.string().nullable(),
  size: z.number().int(),
  /** Pages of a PDF or slides of a deck. */
  pageCount: z.number().int().nullable(),
  /** Pages or images with no text layer, which are not searchable until OCR is added. */
  needsOcrPages: z.number().int(),
  createdAt: z.string(),
});
export type BotSource = z.infer<typeof BotSourceSchema>;
