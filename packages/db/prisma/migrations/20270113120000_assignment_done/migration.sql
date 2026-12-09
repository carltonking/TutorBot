-- Additive: the previous release never reads this column.
ALTER TABLE "assignments" ADD COLUMN "done" BOOLEAN NOT NULL DEFAULT false;
