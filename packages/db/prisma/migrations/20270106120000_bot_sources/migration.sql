-- Additive: the previous release never reads these tables.
CREATE TABLE "bot_sources" (
    "id" TEXT NOT NULL,
    "spaceId" TEXT NOT NULL,
    "botId" TEXT NOT NULL,
    "artifactId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'parsing',
    "error" TEXT,
    "pageCount" INTEGER,
    "needsOcrPages" INTEGER NOT NULL DEFAULT 0,
    "chunkCount" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "bot_sources_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "bot_source_chunks" (
    "id" TEXT NOT NULL,
    "spaceId" TEXT NOT NULL,
    "botId" TEXT NOT NULL,
    "sourceId" TEXT NOT NULL,
    "ordinal" INTEGER NOT NULL,
    "position" INTEGER NOT NULL,
    "locator" TEXT NOT NULL,
    "text" TEXT NOT NULL,

    CONSTRAINT "bot_source_chunks_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "bot_sources_artifactId_key" ON "bot_sources"("artifactId");
CREATE INDEX "bot_sources_botId_createdAt_idx" ON "bot_sources"("botId", "createdAt");
CREATE UNIQUE INDEX "bot_source_chunks_sourceId_ordinal_key" ON "bot_source_chunks"("sourceId", "ordinal");
CREATE INDEX "bot_source_chunks_botId_idx" ON "bot_source_chunks"("botId");

-- Prisma cannot declare expression indexes. The table is new and empty, so this builds at once.
CREATE INDEX "bot_source_chunks_search_idx" ON "bot_source_chunks"
USING GIN (to_tsvector('simple', "text"));

ALTER TABLE "bot_sources" ADD CONSTRAINT "bot_sources_spaceId_fkey" FOREIGN KEY ("spaceId") REFERENCES "spaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "bot_sources" ADD CONSTRAINT "bot_sources_botId_fkey" FOREIGN KEY ("botId") REFERENCES "bots"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "bot_sources" ADD CONSTRAINT "bot_sources_artifactId_fkey" FOREIGN KEY ("artifactId") REFERENCES "artifacts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "bot_source_chunks" ADD CONSTRAINT "bot_source_chunks_spaceId_fkey" FOREIGN KEY ("spaceId") REFERENCES "spaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "bot_source_chunks" ADD CONSTRAINT "bot_source_chunks_botId_fkey" FOREIGN KEY ("botId") REFERENCES "bots"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "bot_source_chunks" ADD CONSTRAINT "bot_source_chunks_sourceId_fkey" FOREIGN KEY ("sourceId") REFERENCES "bot_sources"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- A bot's sources belong to its Space; parsing runs as a system step.
ALTER TABLE "bot_sources" ENABLE ROW LEVEL SECURITY;
CREATE POLICY bot_sources_tenant ON "bot_sources"
  USING ("spaceId" = NULLIF(current_setting('app.space_id', true), ''));
CREATE POLICY bot_sources_system ON "bot_sources"
  USING ((SELECT app_rls_bypass()));
ALTER TABLE "bot_source_chunks" ENABLE ROW LEVEL SECURITY;
CREATE POLICY bot_source_chunks_tenant ON "bot_source_chunks"
  USING ("spaceId" = NULLIF(current_setting('app.space_id', true), ''));
CREATE POLICY bot_source_chunks_system ON "bot_source_chunks"
  USING ((SELECT app_rls_bypass()));
