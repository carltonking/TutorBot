-- Additive: the previous release never reads this table.
CREATE TABLE "bot_concepts" (
    "id" TEXT NOT NULL,
    "spaceId" TEXT NOT NULL,
    "botId" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "probeCount" INTEGER NOT NULL DEFAULT 0,
    "taughtAt" TIMESTAMP(3),
    "taughtRunId" TEXT,
    "taughtTextStart" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "bot_concepts_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "bot_concepts_botId_key_key" ON "bot_concepts"("botId", "key");
CREATE INDEX "bot_concepts_spaceId_idx" ON "bot_concepts"("spaceId");

ALTER TABLE "bot_concepts" ADD CONSTRAINT "bot_concepts_spaceId_fkey" FOREIGN KEY ("spaceId") REFERENCES "spaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "bot_concepts" ADD CONSTRAINT "bot_concepts_botId_fkey" FOREIGN KEY ("botId") REFERENCES "bots"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- A bot's concepts belong to its Space.
ALTER TABLE "bot_concepts" ENABLE ROW LEVEL SECURITY;
CREATE POLICY bot_concepts_tenant ON "bot_concepts"
  USING ("spaceId" = NULLIF(current_setting('app.space_id', true), ''));
CREATE POLICY bot_concepts_system ON "bot_concepts"
  USING ((SELECT app_rls_bypass()));
