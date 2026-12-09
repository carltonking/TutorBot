-- Additive: the previous release never reads these columns or this table.
ALTER TABLE "assignment_courses" ADD COLUMN "tutorManual" BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE "assignment_notices" ADD COLUMN "title" TEXT;
ALTER TABLE "assignment_notices" ADD COLUMN "unlistedAt" TIMESTAMP(3);
ALTER TABLE "assignment_notices" ADD COLUMN "listed" BOOLEAN NOT NULL DEFAULT true;

-- The titles the student already has are not renames.
UPDATE "assignment_notices" AS n SET "title" = a."title" FROM "assignments" AS a WHERE a."id" = n."assignmentId";

CREATE TABLE "course_updates" (
    "id" TEXT NOT NULL,
    "spaceId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "courseId" TEXT NOT NULL,
    "platform" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "sourceKey" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "url" TEXT,
    "postedAt" TIMESTAMP(3),
    "fingerprint" TEXT,
    "firstSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastSeenAt" TIMESTAMP(3) NOT NULL,
    "toldAt" TIMESTAMP(3),
    "toldFingerprint" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "course_updates_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "course_updates_spaceId_userId_platform_sourceKey_key" ON "course_updates"("spaceId", "userId", "platform", "sourceKey");
CREATE INDEX "course_updates_courseId_idx" ON "course_updates"("courseId");
ALTER TABLE "course_updates" ADD CONSTRAINT "course_updates_spaceId_fkey" FOREIGN KEY ("spaceId") REFERENCES "spaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "course_updates" ADD CONSTRAINT "course_updates_courseId_fkey" FOREIGN KEY ("courseId") REFERENCES "assignment_courses"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Like the dashboard it reports on, it belongs to the student alone.
ALTER TABLE "course_updates" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "course_updates_tenant" ON "course_updates"
    USING ("spaceId" = current_setting('app.space_id', true) AND "userId" = current_setting('app.user_id', true));
CREATE POLICY "course_updates_system" ON "course_updates" USING ((SELECT app_rls_bypass()));
