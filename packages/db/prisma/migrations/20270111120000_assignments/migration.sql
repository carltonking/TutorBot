-- Additive: the previous release never reads these tables.
CREATE TABLE "assignment_courses" (
    "id" TEXT NOT NULL,
    "spaceId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "code" TEXT,
    "term" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "assignment_courses_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "assignments" (
    "id" TEXT NOT NULL,
    "spaceId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "courseId" TEXT NOT NULL,
    "platform" TEXT NOT NULL,
    "sourceKey" TEXT NOT NULL,
    "externalId" TEXT,
    "title" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "dueAt" TIMESTAMP(3),
    "status" TEXT NOT NULL,
    "score" DOUBLE PRECISION,
    "points" DOUBLE PRECISION,
    "url" TEXT,
    "firstSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastSeenAt" TIMESTAMP(3) NOT NULL,
    "lastSyncedAt" TIMESTAMP(3) NOT NULL,
    "estimatedMinutes" INTEGER,
    "priority" TEXT NOT NULL DEFAULT 'auto',
    "notes" TEXT NOT NULL DEFAULT '',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "assignments_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "assignment_syncs" (
    "id" TEXT NOT NULL,
    "spaceId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "state" TEXT NOT NULL DEFAULT 'never',
    "reason" TEXT,
    "runId" TEXT,
    "startedAt" TIMESTAMP(3),
    "finishedAt" TIMESTAMP(3),
    "lastSyncedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "assignment_syncs_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "assignment_courses_spaceId_userId_key_key" ON "assignment_courses"("spaceId", "userId", "key");
CREATE UNIQUE INDEX "assignments_spaceId_userId_platform_sourceKey_key" ON "assignments"("spaceId", "userId", "platform", "sourceKey");
CREATE INDEX "assignments_spaceId_userId_dueAt_idx" ON "assignments"("spaceId", "userId", "dueAt");
CREATE INDEX "assignments_courseId_idx" ON "assignments"("courseId");
CREATE UNIQUE INDEX "assignment_syncs_spaceId_userId_key" ON "assignment_syncs"("spaceId", "userId");

ALTER TABLE "assignment_courses" ADD CONSTRAINT "assignment_courses_spaceId_fkey" FOREIGN KEY ("spaceId") REFERENCES "spaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "assignments" ADD CONSTRAINT "assignments_spaceId_fkey" FOREIGN KEY ("spaceId") REFERENCES "spaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "assignments" ADD CONSTRAINT "assignments_courseId_fkey" FOREIGN KEY ("courseId") REFERENCES "assignment_courses"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "assignment_syncs" ADD CONSTRAINT "assignment_syncs_spaceId_fkey" FOREIGN KEY ("spaceId") REFERENCES "spaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- A student's dashboard belongs to them in their Space: other members never see it.
ALTER TABLE "assignment_courses" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "assignment_courses_tenant" ON "assignment_courses"
    USING ("spaceId" = current_setting('app.space_id', true) AND "userId" = current_setting('app.user_id', true));
CREATE POLICY "assignment_courses_system" ON "assignment_courses" USING ((SELECT app_rls_bypass()));

ALTER TABLE "assignments" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "assignments_tenant" ON "assignments"
    USING ("spaceId" = current_setting('app.space_id', true) AND "userId" = current_setting('app.user_id', true));
CREATE POLICY "assignments_system" ON "assignments" USING ((SELECT app_rls_bypass()));

ALTER TABLE "assignment_syncs" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "assignment_syncs_tenant" ON "assignment_syncs"
    USING ("spaceId" = current_setting('app.space_id', true) AND "userId" = current_setting('app.user_id', true));
CREATE POLICY "assignment_syncs_system" ON "assignment_syncs" USING ((SELECT app_rls_bypass()));
