-- Additive: the previous release never reads these columns or this table, and the old code's
-- inserts (with no userId) still pass the new insert check.
ALTER TABLE "user" ADD COLUMN "teachFirst" BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE "bot_quiz_questions" ADD COLUMN "userId" TEXT;
ALTER TABLE "bot_quiz_questions" ADD COLUMN "purpose" TEXT;
ALTER TABLE "bot_quiz_questions" ADD COLUMN "askMessageId" TEXT;
ALTER TABLE "bot_quiz_questions" ADD COLUMN "result" TEXT;
ALTER TABLE "bot_quiz_questions" ADD COLUMN "feedback" TEXT;
ALTER TABLE "bot_quiz_questions" ADD COLUMN "reviewBefore" JSONB;

-- A question belongs to the learner its run asked, or the tutor's owner when the run is gone.
UPDATE "bot_quiz_questions" AS q
SET "userId" = COALESCE(
  (SELECT r."userId" FROM "runs" AS r WHERE r."id" = q."runId"),
  (SELECT b."userId" FROM "bots" AS b WHERE b."id" = q."botId")
);

-- Questions hold answer keys, so they belong to the learner alone, like their dashboard. A row
-- with no userId (written by the previous release while this one deploys) can still be inserted
-- but is read only by the system.
DROP POLICY bot_quiz_questions_tenant ON "bot_quiz_questions";
CREATE POLICY bot_quiz_questions_tenant ON "bot_quiz_questions"
  USING ("spaceId" = NULLIF(current_setting('app.space_id', true), '')
    AND "userId" = NULLIF(current_setting('app.user_id', true), ''))
  WITH CHECK ("spaceId" = NULLIF(current_setting('app.space_id', true), '')
    AND ("userId" IS NULL OR "userId" = NULLIF(current_setting('app.user_id', true), '')));

CREATE TABLE "bot_explanation_requests" (
    "id" TEXT NOT NULL,
    "spaceId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "botId" TEXT NOT NULL,
    "threadId" TEXT NOT NULL,
    "about" TEXT,
    "requestedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "resolvedAt" TIMESTAMP(3),

    CONSTRAINT "bot_explanation_requests_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "bot_explanation_requests_botId_requestedAt_idx" ON "bot_explanation_requests"("botId", "requestedAt");
CREATE INDEX "bot_explanation_requests_spaceId_idx" ON "bot_explanation_requests"("spaceId");
ALTER TABLE "bot_explanation_requests" ADD CONSTRAINT "bot_explanation_requests_spaceId_fkey" FOREIGN KEY ("spaceId") REFERENCES "spaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "bot_explanation_requests" ADD CONSTRAINT "bot_explanation_requests_botId_fkey" FOREIGN KEY ("botId") REFERENCES "bots"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "bot_explanation_requests" ENABLE ROW LEVEL SECURITY;
CREATE POLICY bot_explanation_requests_tenant ON "bot_explanation_requests"
  USING ("spaceId" = NULLIF(current_setting('app.space_id', true), '')
    AND "userId" = NULLIF(current_setting('app.user_id', true), ''));
CREATE POLICY bot_explanation_requests_system ON "bot_explanation_requests"
  USING ((SELECT app_rls_bypass()));
