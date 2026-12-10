-- The previous release inserts quiz questions without a userId and reads each back (INSERT ...
-- RETURNING), which the tenant policy refuses for a row with no user. A missing userId now takes
-- the session's user, so those rows pass the policy and stay readable by the learner asked.
ALTER TABLE "bot_quiz_questions" ALTER COLUMN "userId" SET DEFAULT NULLIF(current_setting('app.user_id', true), '');

ALTER POLICY bot_quiz_questions_tenant ON "bot_quiz_questions"
  WITH CHECK ("spaceId" = NULLIF(current_setting('app.space_id', true), '')
    AND "userId" = NULLIF(current_setting('app.user_id', true), ''));
