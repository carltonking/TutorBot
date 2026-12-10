-- Additive: a nullable column the previous release never reads. A row without it has its next
-- sync run asked to read announcements.
ALTER TABLE "assignment_syncs" ADD COLUMN "announcementsAskedAt" TIMESTAMP(3);
