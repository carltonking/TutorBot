-- Additive: the previous release never reads these columns or this table.
ALTER TABLE "bot_concepts" ADD COLUMN "level" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "bot_concepts" ADD COLUMN "answerCount" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "bot_concepts" ADD COLUMN "correctCount" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "bot_concepts" ADD COLUMN "lastPracticedAt" TIMESTAMP(3);
ALTER TABLE "bot_concepts" ADD COLUMN "dueAt" TIMESTAMP(3);
ALTER TABLE "bot_concepts" ADD COLUMN "misconception" TEXT;

CREATE TABLE "bot_quiz_questions" (
    "id" TEXT NOT NULL,
    "spaceId" TEXT NOT NULL,
    "botId" TEXT NOT NULL,
    "runId" TEXT NOT NULL,
    "conceptKey" TEXT NOT NULL,
    "conceptLabel" TEXT NOT NULL,
    "question" TEXT NOT NULL,
    "correctOption" TEXT,
    "explanation" TEXT,
    "state" TEXT NOT NULL DEFAULT 'asked',
    "answeredAt" TIMESTAMP(3),
    "recordedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "bot_quiz_questions_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "bot_quiz_questions_botId_createdAt_idx" ON "bot_quiz_questions"("botId", "createdAt");
CREATE INDEX "bot_quiz_questions_runId_idx" ON "bot_quiz_questions"("runId");
CREATE INDEX "bot_quiz_questions_spaceId_idx" ON "bot_quiz_questions"("spaceId");

ALTER TABLE "bot_quiz_questions" ADD CONSTRAINT "bot_quiz_questions_spaceId_fkey" FOREIGN KEY ("spaceId") REFERENCES "spaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "bot_quiz_questions" ADD CONSTRAINT "bot_quiz_questions_botId_fkey" FOREIGN KEY ("botId") REFERENCES "bots"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- A bot's questions belong to its Space.
ALTER TABLE "bot_quiz_questions" ENABLE ROW LEVEL SECURITY;
CREATE POLICY bot_quiz_questions_tenant ON "bot_quiz_questions"
  USING ("spaceId" = NULLIF(current_setting('app.space_id', true), ''));
CREATE POLICY bot_quiz_questions_system ON "bot_quiz_questions"
  USING ((SELECT app_rls_bypass()));
