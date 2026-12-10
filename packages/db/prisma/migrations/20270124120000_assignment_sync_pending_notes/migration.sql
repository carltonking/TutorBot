-- Additive: nullable columns the previous release never reads. A note the latest run carried is
-- kept here until that run reports, then moved to costNotedRuns/costNotedUsd/announcementsAskedAt.
ALTER TABLE "assignment_syncs" ADD COLUMN "pendingCostRuns" INTEGER,
ADD COLUMN "pendingCostUsd" DOUBLE PRECISION,
ADD COLUMN "pendingAnnouncementsAt" TIMESTAMP(3);
