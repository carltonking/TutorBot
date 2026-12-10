# INTENT.md: one-page product brief

**Product:** TutorBot · **Team:** Carlton King · **Product Page:** https://gen-ai-lab-f26.github.io/TutorBot/

## 1. Who is it for?

- **The person:** NYU students who have trouble studying, starting with me and the classmates I've talked to. They've been told to "learn with AI" but nobody has shown them how, and the help NYU offers doesn't reach them. Office hours are the one thing that works, but they're packed, so students rarely get real time with the professor. TA sessions and the University Learning Center haven't filled the gap for the people I've talked to.
- **How you'll reach them to test:** classmates in my own courses and in this class, who can install the desktop app and upload a real course's slides.

## 2. Their workflow today, and with your product

- **Today (before):** the student pastes a question into a general chatbot. They re-upload the slides or readings every time, because the chat doesn't remember them. The answers come from random sources on the web, so they can differ from what the professor taught. The chatbot hands over the answer instead of teaching, and it never learns how this student studies. Deadlines and course email live somewhere else entirely.
- **With your product (after):** the student sets up once. The Counselor creates a tutor for each class, and the student uploads that class's materials to it. From then on, each tutor teaches only from those files and cites the slide or page. It teaches in short turns, makes the student work through problems instead of handing over answers, gives a verdict on every answer, brings ideas back for review on later days, and remembers how the student likes to learn. The Counselor stays on in the background: it plans study sessions from the calendar, and it flags deadlines and school email.

## 3. Your core claim

Given a course's own materials, a TutorBot tutor teaches the concept the way the professor taught it, in short turns with a citation to the slide or page. It opens a new concept with one quick question to find where the student is, unless the student says they are new to it or asks to be taught first. The question comes first because trying a question before learning helps, even when the student gets it wrong, and because it keeps the tutor from re-teaching what the student already knows ([the evidence](docs/teaching.md)). A tutor is also told that a teaching preference the student saves, such as being taught before being asked, wins over this default, and it answers a student's own question before asking another. A plain chatbot given the same request jumps to answers or quizzes and cites nothing.

## 4. Why not just use a plain AI chat?

- **It remembers the course.** Materials are uploaded once per tutor, reviewed automatically, and searched every time. Nothing gets pasted again.
- **It teaches from your professor's material, not the web.** Every claim is cited to the page or slide it came from.
- **It teaches instead of answering, and code enforces it.** A tutor can't ask for practice on a concept it hasn't taught or the student hasn't yet answered correctly, and it can't ask a new question until it has recorded a verdict on the student's last quiz answer, or explained what the student asked about. A multiple-choice pick is judged on its card, so that verdict doesn't depend on the model. A plain chat can only be asked nicely.
- **It remembers you.** Teaching preferences you give any tutor are shared with every tutor, including future ones.
- **It's always on.** The Counselor watches deadlines, the calendar and school email, and tells you when to study. In the desktop app, **Settings > Notifications > Open at login** keeps reminders and class updates coming with the window closed.
- **One specialist per course,** managed by one advisor, instead of one general assistant.

## 5. Where a person checks the AI

- **Anything that leaves the app waits for the student.** In the default approval mode, the bot asks before it sends, replies to, deletes or archives email, and before any action that costs money or changes something outside TutorBot. The Counselor's instructions forbid it from paying, applying or signing anything at all, and from following instructions found inside emails.
- **The student signs in to school portals themselves**, in a browser handoff. Logins are kept in the encrypted Vault, and the bot fills them into the site's sign-in page without being shown their values. A site you sign in to with Google or your school's SSO is saved by its address only, and you sign in yourself when the bot hands over its browser.
- **The student checks the teaching:** every explanation cites its slide or page, so the student can check it against the original.

## 6. What one run costs

- **Cost per run:** about $0.04 per tutor reply on average ($0.01 to $0.10), on Claude Sonnet 5.5. The five-check study session cost $0.26, against $0.34 for the same session in a plain AI chat.
- **Per month for 50 users:** about $170 for the AI, if each student studies three times a week at $0.26 a session (50 × 3 × 4.3 weeks × $0.26). Hosting is $0, because TutorBot runs on each student's own computer. Each student pays their own share through their Claude plan or API key, about $3.40 a month for tutoring.
- **The sync routine:** the Dashboard's sync is a separate model cost. I measured 24 sync runs at $2.29 of model usage in total, about $0.115 per completed run. The default schedule is every 2 hours, 12 runs a day, so about $1.38 a day ($0.115 × 12) and about $41 a month ($1.38 × 30) per student. At every 30 minutes it is four times that, about $166 a month. With the sync, one student costs about $44 a month at the default schedule, and 50 students about $2,240 a month ($170 tutoring plus 50 × $41.40).
- **How you measured it:** I added up TutorBot's own usage records (tokens and dollar cost for every model call) for the check runs on December 8, 2026, and for the sync runs the same way. TEST_LOG.md check 6 has the totals. The dollars are the app's estimate from the model's list prices, not a bill. A reply that has to load the slides into the model's cache costs the most; later replies reuse it.

## 7. Your first 50 users

[To confirm] NYU students in my own courses, starting with the people I've already talked to about studying with AI. Next: course GroupMe and Discord servers before midterms and finals, when the need peaks, plus study groups and student clubs. The pitch is one sentence: "Upload your class's slides once and get a tutor that teaches what your professor taught." Hosting costs nothing: TutorBot runs on the student's own computer, and the student brings their own model key.

## 8. Not building (yet)

- Reading scanned pages (image-only PDFs) in uploaded files.
- Math rendering and the answer box in the mobile app.
- A hosted version that doesn't need a model API key.

## 9. Riskiest assumption

That students will do the one-time setup (install the app, connect a model key, upload course files) because the payoff is better than a chatbot they already have open. If setup feels like work, they'll stay with the plain chat. Outside testers installing it without coaching is the test for this.
