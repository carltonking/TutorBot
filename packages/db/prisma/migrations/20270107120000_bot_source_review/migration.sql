-- Additive: the previous release never reads these columns, and a row without them looks unreviewed.
ALTER TABLE "bot_sources" ADD COLUMN "analyzedAt" TIMESTAMP(3);
ALTER TABLE "bot_sources" ADD COLUMN "removedAt" TIMESTAMP(3);
