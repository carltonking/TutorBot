-- Additive: a nullable column the previous release never reads.
ALTER TABLE "assignment_courses" ADD COLUMN "gradeWeights" JSONB;
