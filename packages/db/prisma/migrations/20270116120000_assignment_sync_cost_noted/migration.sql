-- Additive: a nullable column the previous release never reads; a row without it has told no cost yet.
ALTER TABLE "assignment_syncs" ADD COLUMN "costNotedRuns" INTEGER;
