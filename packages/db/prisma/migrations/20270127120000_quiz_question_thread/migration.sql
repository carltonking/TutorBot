-- Additive: a nullable column the previous release never reads or writes; its rows stay null and
-- count for the course chat.
ALTER TABLE "bot_quiz_questions" ADD COLUMN "threadId" TEXT;
