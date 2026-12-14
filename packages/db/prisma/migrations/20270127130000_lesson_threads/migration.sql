-- Additive: columns the previous release never reads. Its threads keep kind 'chat', and it makes
-- no lessons, so no row needs a backfill.
ALTER TABLE "threads" ADD COLUMN "kind" TEXT NOT NULL DEFAULT 'chat',
ADD COLUMN "title" TEXT,
ADD COLUMN "lessonState" TEXT,
ADD COLUMN "lessonPlan" JSONB,
ADD COLUMN "resolvedAt" TIMESTAMP(3),
ADD COLUMN "stateChangedAt" TIMESTAMP(3);

CREATE INDEX "threads_helperBotId_kind_resolvedAt_idx" ON "threads"("helperBotId", "kind", "resolvedAt");
