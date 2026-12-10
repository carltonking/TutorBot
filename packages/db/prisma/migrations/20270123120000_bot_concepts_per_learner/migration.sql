-- Additive: the previous release neither knows the column nor writes it. A row it inserts takes
-- the session's user from the default, so it passes the learner's policy and stays readable.
-- Its upserts on ("botId", "key") keep working because that unique index stays until the
-- deferred migration after this one.
ALTER TABLE "bot_concepts" ADD COLUMN "userId" TEXT DEFAULT NULLIF(current_setting('app.user_id', true), '');

-- A concept belongs to the learner who first answered on it, or the tutor's owner when no
-- question is left to say.
UPDATE "bot_concepts" AS c
SET "userId" = COALESCE(
  (SELECT q."userId" FROM "bot_quiz_questions" AS q
    WHERE q."botId" = c."botId" AND q."conceptKey" = c."key" AND q."userId" IS NOT NULL
    ORDER BY q."createdAt" LIMIT 1),
  (SELECT b."userId" FROM "bots" AS b WHERE b."id" = c."botId")
);

CREATE UNIQUE INDEX "bot_concepts_botId_userId_key_key" ON "bot_concepts"("botId", "userId", "key");

-- Progress belongs to the learner alone, like their quiz questions.
DROP POLICY bot_concepts_tenant ON "bot_concepts";
CREATE POLICY bot_concepts_tenant ON "bot_concepts"
  USING ("spaceId" = NULLIF(current_setting('app.space_id', true), '')
    AND "userId" = NULLIF(current_setting('app.user_id', true), ''));
