-- One-time data fix: 0.17.28 recorded a daily cost as told when its run reported, though that run
-- failed before posting, so the student never heard it and the rise note could never fire. A row
-- without a cost told has the next run carry the schedule cost note again. The previous release
-- reads these columns as nullable, so it keeps working.
UPDATE "assignment_syncs"
SET "costNotedRuns" = NULL, "costNotedUsd" = NULL;
