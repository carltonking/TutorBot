-- Additive: a nullable column the previous release never reads; a row without it has no site list yet.
ALTER TABLE "assignment_syncs" ADD COLUMN "sites" JSONB;
