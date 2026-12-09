-- Additive: the previous release never reads these columns or this table.
ALTER TABLE "bots" ADD COLUMN "classUpdates" BOOLEAN NOT NULL DEFAULT true;

ALTER TABLE "assignment_courses" ADD COLUMN "tutorBotId" TEXT;
CREATE INDEX "assignment_courses_tutorBotId_idx" ON "assignment_courses"("tutorBotId");
ALTER TABLE "assignment_courses" ADD CONSTRAINT "assignment_courses_tutorBotId_fkey" FOREIGN KEY ("tutorBotId") REFERENCES "bots"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE TABLE "assignment_notices" (
    "assignmentId" TEXT NOT NULL,
    "spaceId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "dueAt" TIMESTAMP(3),
    "status" TEXT NOT NULL,
    "score" DOUBLE PRECISION,
    "change" TEXT,
    "changedAt" TIMESTAMP(3),
    "remindersDueAt" TIMESTAMP(3),
    "remindedLeads" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "assignment_notices_pkey" PRIMARY KEY ("assignmentId")
);

CREATE INDEX "assignment_notices_spaceId_userId_idx" ON "assignment_notices"("spaceId", "userId");
ALTER TABLE "assignment_notices" ADD CONSTRAINT "assignment_notices_assignmentId_fkey" FOREIGN KEY ("assignmentId") REFERENCES "assignments"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "assignment_notices" ADD CONSTRAINT "assignment_notices_spaceId_fkey" FOREIGN KEY ("spaceId") REFERENCES "spaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Like the dashboard it reports on, it belongs to the student alone.
ALTER TABLE "assignment_notices" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "assignment_notices_tenant" ON "assignment_notices"
    USING ("spaceId" = current_setting('app.space_id', true) AND "userId" = current_setting('app.user_id', true));
CREATE POLICY "assignment_notices_system" ON "assignment_notices" USING ((SELECT app_rls_bypass()));

-- What the student already has is not news: the first class update after this reports only what
-- changes from here, and queues reminders for the open work it finds.
INSERT INTO "assignment_notices" ("assignmentId", "spaceId", "userId", "dueAt", "status", "score", "updatedAt")
SELECT "id", "spaceId", "userId", "dueAt", "status", "score", CURRENT_TIMESTAMP FROM "assignments";
