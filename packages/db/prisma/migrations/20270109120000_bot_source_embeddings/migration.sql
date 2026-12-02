-- Additive: nullable columns the previous release never reads; a chunk without them is searched by keyword only.
ALTER TABLE "bot_source_chunks" ADD COLUMN "embedding" BYTEA;
ALTER TABLE "bot_source_chunks" ADD COLUMN "embeddingModel" TEXT;
