-- Additive: the previous release never reads these columns.
ALTER TABLE "bot_concepts" ADD COLUMN "level" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "bot_concepts" ADD COLUMN "answerCount" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "bot_concepts" ADD COLUMN "correctCount" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "bot_concepts" ADD COLUMN "lastPracticedAt" TIMESTAMP(3);
ALTER TABLE "bot_concepts" ADD COLUMN "dueAt" TIMESTAMP(3);
ALTER TABLE "bot_concepts" ADD COLUMN "misconception" TEXT;
ALTER TABLE "bot_concepts" ADD COLUMN "questionOpenAt" TIMESTAMP(3);
