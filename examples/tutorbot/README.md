# TutorBot course tutor

1. Choose **New bot** and give it a name. The tutor opens the conversation by asking which course or subject you're studying.
2. Reply with the subject, then share a course website or attach a lecture PDF, assignment, or other course material. For a page that requires sign-in, have the tutor open the link in its computer. Sign in during the browser handoff and choose **I’m done**. Use a **Private** computer under the tutor’s advanced settings for a separate login session. You can also upload a course export. [Computer controls](../../docs/computer.md)
3. Start a lesson or continue setup with a grade goal, weekly study time, practice preferences, and an optional study check-in schedule.
4. Ask for a short practice question. Try a plausible wrong answer and check whether the next explanation and question address the specific mistake.
5. If Gmail is available in **Connect apps**, you can authorize it for help drafting instructor replies. Review the recipient and message before asking the tutor to send. You can skip email setup.

A model must be connected for lessons and follow-up questions. Proactive study check-ins use the tutor's routines. You can review or pause them in the tutor's settings. Website monitoring and official grade imports are future features.

To launch a course site directly, send `Open in the bot browser: https://your-school.example.edu/course`. After signing in, send `Read the current browser page: list upcoming due dates` to inspect the open page before the model answers.
