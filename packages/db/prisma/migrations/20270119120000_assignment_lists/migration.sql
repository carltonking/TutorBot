-- Additive: nullable columns the previous release never reads. A row without a list decides
-- nothing about work gone from a list.
ALTER TABLE "assignments" ADD COLUMN "listKey" TEXT;
ALTER TABLE "assignment_syncs" ADD COLUMN "lists" JSONB;
ALTER TABLE "assignment_syncs" ADD COLUMN "bouncedAt" TIMESTAMP(3);
