-- Additive: a nullable column the previous release never reads. A row without it is compared
-- with the estimate the Counselor quotes for its schedule.
ALTER TABLE "assignment_syncs" ADD COLUMN "costNotedUsd" DOUBLE PRECISION;
