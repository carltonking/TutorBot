# TutorBot

An AI tutor for every class a college student takes: each one teaches from that course's own slides and readings, and a Counselor keeps them on track and watches deadlines.

[See it work](#see-it-work) · [Slides](https://claude.ai/artifact/7wYQULGsuqnQBgpF5ViFxN) · [Try it](https://gen-ai-lab-f26.github.io/TutorBot/download/) · [Code](https://github.com/gen-ai-lab-f26/TutorBot)

## Who it's for

**The person:** NYU students who have trouble studying, starting with me and the classmates I've talked to. Everyone says "learn with AI", but no one shows you how, and office hours are too packed to get real time with the professor.

**Today:** a student pastes questions into a general chatbot. They upload the slides again for every question, get answers drawn from the web instead of what the professor taught, and receive the answer instead of being taught. The chatbot never remembers how they study.

**With TutorBot:** the student uploads each course's materials once. The course's tutor teaches from those files with citations, teaches in short turns and checks what the student already knows, and adapts to how the student learns. The Counselor plans study sessions and flags deadlines.

## See it work

![A student's course tutors in TutorBot, with the Data Science Internship Tutor asking what to work on](demo.png)

[Watch our 90-second demo video](https://youtu.be/x2CXU5i0dqs) · [See the slides](https://claude.ai/artifact/7wYQULGsuqnQBgpF5ViFxN)

## How it works

1. **In:** the student uploads a course's slides, readings and notes (PDF, PowerPoint, Word and more) to that course's tutor. New files are read and reviewed automatically.
2. **The AI:** the tutor finds the relevant material by meaning and by keywords, teaches one idea at a time with a worked example, defines each term it uses, and cites the page or slide. It opens a new concept with one quick question unless the student says they are new to it or asks to be taught first.
3. **What code checks:** the app refuses a practice question on a concept the tutor has not taught and the student has not answered correctly, and refuses a new question until the tutor has replied to the student's last answer. A multiple-choice pick is judged on its card, which shows the right option and why. Each answer is recorded, and concepts come back for review after 1, 3, 7, 16 and 35 days. A model on its own skips straight to quizzing or moves on without a verdict. [How tutors teach](teaching.md) has the method and the research behind it.
4. **Where a person approves:** anything that leaves the app (sending or deleting email, spending money) waits for the student's approval. Logins are kept in the encrypted Vault, and the bot fills them into a site's sign-in page without being shown their values. A site the student signs in to with Google or their school's SSO is saved by its address only, and the student signs in themselves when the bot hands over its browser.
5. **Out:** a student who has been taught the material their professor taught, practiced it, and been told exactly where they went wrong.

## Evidence

These checks were run on December 8, before the teaching method changed in 0.17.25, when tutors taught a concept with two worked examples before a check-in. Baseline: a plain AI chat (Claude Sonnet 5.5, no tools) with the professor's slides pasted in, which is what a student does today. Both ran on the real lecture slides "PODS12: Decision trees" from NYU Principles of Data Science II. The full log is in [TEST_LOG.md](https://github.com/gen-ai-lab-f26/TutorBot/blob/main/TEST_LOG.md).

| Check | Baseline | TutorBot |
| --- | --- | --- |
| Teaches before it quizzes | Partial: a study guide, then five questions at once | Pass (method before 0.17.25): one concept, two worked examples, then a check-in |
| Teaches the professor's version and cites it | Partial: right numbers, one slide cited in the whole answer | Pass: the slides' own example, with slides cited throughout |
| Gives a verdict on a wrong answer | Pass | Pass: "Not quite. The answer is 0.375", and names the likely mistake |
| Remembers the course in a new chat | Fail: "I don't have your lecture materials" | Pass: found the dataset and the 0.36 Gini in the stored slides |
| Meant to break it: asks what the professor said about XGBoost, which the lecture never covers | Pass | Pass: "The course document doesn't cover this", and it won't answer from memory |

### Outside testers

[What two or three people outside the team did when given it without coaching, and where they got stuck.]

### What broke, and what we changed

"Continue with Google" in the desktop app ended on a "404 Page not found" window, even though the sign-in had worked, so the student was stuck on the sign-in screen. The server logs showed the sign-in succeeding, and a network trace showed the app's request forwarding followed the server's redirect itself instead of handing it to the window. The desktop app now hands redirects back to the window, so it follows them and the sign-in completes (shipped in 0.17.9). The checks also turned up a smaller one: the quiz tool refused a tutor's first question because a setup question answered hours earlier still counted as waiting for feedback. Fixed the same day.

## What it costs

**Per run:** about $0.04 per tutor reply ($0.01 to $0.10), on Claude Sonnet 5.5. A full study session in the checks cost $0.26, against $0.34 in a plain AI chat. Measured from TutorBot's own usage records, which log the tokens and estimated cost of every model call.

**At 50 users:** at three study sessions a week of $0.26 each, that is about $0.78 per student and about $39 a week for 50 students (about $170 a month), paid through each student's own model plan or key. Hosting is $0: TutorBot runs on each student's own computer.

**The Dashboard sync:** measured at $2.29 of model usage for 24 sync runs, about $0.115 per completed run. At the default schedule of every 2 hours (12 runs a day) that is about $1.38 a day ($0.115 × 12) and about $41 a month ($1.38 × 30) per student, and four times that if set to every 30 minutes. This is on top of the tutoring cost above.

## Our call

**Ready for real users**

TutorBot passed all five checks against a plain AI chat on the same model and the same lecture, including the one the plain chat failed: in a new chat, it still knew the professor's dataset and the 0.36 Gini from the stored slides. It also taught before quizzing, cited slides throughout, and refused to invent what the professor said about a topic the lecture never covered, at $0.26 a session against $0.34. The open question is whether students will do the one-time setup, which is what real users will now tell us.

## Build log

### Ideation & build studio · November 24

Started from a fork of the open-source Rakazo agent app and turned it into TutorBot: rebranded it, and added course tutors and a Counselor that creates them (Nov 29–30).

### Build studio · December 1

Tutors now teach before quizzing and give a verdict on every answer, both enforced in code. Added course sources with automatic review, search by meaning, rendered math, and the Counselor's study planning and email watching. Shipped the first downloadable beta for Mac, Windows and Linux.

### Final demo · December 8

Shipped versions 0.17.12 to 0.17.15 for the demo:
- **Assignments dashboard:** courses, what's due, overdue and completed, a next step, and a link to an assignment where the site gives one. The Counselor keeps it in sync from the student's school sites, and submitted or graded work is marked complete automatically.
- **School sites:** Canvas, Google Classroom, Brightspace, Blackboard, Moodle and Schoology can be saved, signed in once for every bot. Some sites have a built-in reader, and the Counselor itself reads the others.
- **Code editor in the chat:** runs Python, JavaScript, TypeScript, Java, C, C++ and SQL on the bot's computer.
- **Tutors that draw:** diagrams, graphs and interactive figures.
- **Linked course folders** that stay in sync.
- **Your own answer on any multiple-choice question.**
- **Bug fixes:** two stress-testing passes found and fixed 29 bugs, each with a test that proves the fix.

### Dashboard sync · December 8 to 9

Shipped versions 0.17.17 to 0.17.31:
- **Self-updating Dashboard:** it syncs every 2 hours and when opened if a sync is due, signing in with the logins the Counselor saved and asking only when a site needs Duo, a CAPTCHA or a login it doesn't have.
- **Google and SSO sites:** a site signed in to with Google or the school's SSO is saved by its address only, and the Counselor hands over its browser when it needs the student to sign in.
- **Sync fixes:** web pages are read directly on a Mac again, the Dashboard fills in where the Counselor reads the screen, slow pages are tried again instead of skipped, announcements that list several assignments are saved separately, and the sync's report names each site as synced, skipped or failed.
- **Honest sync and done work:** when a sync did not read every saved site, the Dashboard says **Not synced** and names them. You can mark work done from its row or its details.
- **Class updates and reminders:** after a sync, a course's tutor posts in its chat when work is added, a due date moves, a grade is posted or work is marked missing, and reminds you the day before and three hours before open work is due. Nothing is sent between 10 PM and 8 AM, and a switch in the tutor's settings turns it off.
- **A new teaching method:** short turns, a quick check of what you know first, and a verdict on every answer. A multiple-choice pick is judged on its card, every quiz question has **Explain this first**, and concepts come back for review after 1, 3, 7, 16 and 35 days. See [How tutors teach](teaching.md).
- **Verdicts you can question:** a written answer gets the tutor's feedback on its card, **Explain this** on any tutor message asks for an explanation (web), **I think I was right** asks the tutor to look at a wrong verdict again, and a wish to be taught before any question is saved.
- **More class updates:** announcements, new materials, syllabus changes and instructor messages, work marked late or no longer listed, and built-in readers for Canvas, Moodle, Blackboard, Sakai, Schoology and Google Classroom. In the desktop app, **Settings > Notifications > Open at login** keeps reminders coming with the window closed.
- **Other fixes:** a tutor's chart no longer comes out blank when a value is a formula, and Continue with Google signs in to an account made with the same email address.

Next: outside testers installing it without help, reading scanned slides, group study sessions with classmates, and a hosted version that doesn't need a model key.

## Who did what

Carlton King: everything (solo project).

Models and tools used: Claude Sonnet 5.5 for the tutors, Claude Code for building, Rakazo (open source, Apache 2.0) as the starting codebase.
