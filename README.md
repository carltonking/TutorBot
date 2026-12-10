# TutorBot

> **One line:** For college students juggling several courses: a separate AI tutor for each class that teaches from your own course materials, plus a Counselor that manages them.

- **Team:** Carlton King
- **Product Page:** https://gen-ai-lab-f26.github.io/TutorBot/
- **Live app or demo:** Desktop app, beta v0.17.29 ([download page](https://gen-ai-lab-f26.github.io/TutorBot/download/))

## Start here

1. **Download the app** for your computer:

   | Computer                     | Download                                                                                                                            |
   | ---------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
   | Mac (Apple silicon or Intel) | [TutorBot-0.17.29-universal.dmg](https://github.com/carltonking/TutorBot/releases/download/v0.17.29/TutorBot-0.17.29-universal.dmg) |
   | Windows 10 or newer          | [TutorBot-Setup-0.17.29.exe](https://github.com/carltonking/TutorBot/releases/download/v0.17.29/TutorBot-Setup-0.17.29.exe)         |
   | Linux                        | [TutorBot-0.17.29.AppImage](https://github.com/carltonking/TutorBot/releases/download/v0.17.29/TutorBot-0.17.29.AppImage)           |

2. **Follow the [install guide](docs/install.md):** opening the unsigned beta, Docker, and connecting a model.
3. **Try the [course tutor walkthrough](examples/tutorbot/README.md)** to set up your first tutor.

Other versions are on the [Releases page](https://github.com/carltonking/TutorBot/releases).

## What it does

- **Counselor.** Your academic advisor. It sets up a tutor for each class with a brief on the course, signs in to school portals on the tutors' behalf, tracks deadlines and grades, plans daily study sessions from your calendar, and watches connected email for anything school related.
- **Course tutors.** Each tutor teaches one course in short turns: one idea at a time, every term defined, then a question that has you do the thinking. Before teaching a concept it asks one quick question to see what you know, unless you say you are new to it or ask to be taught first. Every answer gets a verdict, and the app holds the tutor to it: it cannot ask another question until it has replied to your answer, and it cannot ask for practice on a concept it has not taught or you have not yet answered correctly. See [How tutors teach](docs/teaching.md).
- **Sources.** Upload files or whole folders to a tutor (PDF, PowerPoint, Word, HTML, text, Markdown, CSV). New files are read and reviewed automatically, and the tutor teaches only from them, citing the page or slide it used. See [Sources](docs/sources.md).
- **Questions you can answer in place.** Practice questions show buttons or a short answer box with a live LaTeX preview, and math renders throughout the chat.
- **Verdicts and review.** Pick an option on a multiple-choice question and its card says at once whether you were right, shows the right option and why. Every quiz question has **Explain this first** for a term you do not know: the tutor explains before it asks anything new. A written answer gets the tutor's verdict and feedback on its card. On the web, **Explain this** on any tutor message asks for an explanation, and **I think I was right** on a wrong verdict asks the tutor to look again and correct the record if its answer key was wrong. Tutors record how you did on each concept and bring it back for review after 1, 3, 7, 16 and 35 days.
- **Dashboard and School sites.** Save your school sites once and the Counselor syncs them into one list of courses and what is due, overdue or done, every 2 hours and when you open the Dashboard, if a sync is due. It supports Canvas, Google Classroom, Brightspace, Blackboard, Moodle, Sakai, Schoology, Gradescope, WebAssign, Cengage and Pearson, and knows other homework sites such as McGraw Hill Connect, ALEKS, WileyPLUS, zyBooks, Top Hat, Achieve and Perusall. Some sites have a built-in reader; the Counselor reads the others itself. The sync is told to only read: it never submits or changes anything on a school site. A site you sign in to with Google or your school's SSO is saved by its address only, and you sign in when the Counselor hands you its browser. Mark work done yourself with the check on its row or in its details. If a sync did not read every saved site, the Dashboard says **Not synced** and names them.
- **Class updates and reminders.** After a sync, a course's tutor posts in its chat when work is added, a due date appears or moves, a grade is posted or changed, work is marked missing or late, or work is no longer listed, and passes on announcements, new materials, syllabus changes and instructor messages the Counselor finds while syncing. It also reminds you the day before and three hours before open work is due, and sends nothing between 10 PM and 8 AM. This is for a private Space only, and the Counselor speaks for a course with no tutor linked. Turn it off with **Class updates and reminders** in the tutor's settings. In the desktop app, turn on **Settings > Notifications > Open at login** so reminders and class updates keep coming while the window is closed.
- **Shared teaching preferences.** Tell any tutor how you like to learn, and every tutor follows it, including ones created later.

**Known limits:** scanned pages in uploaded files are not read yet, and the mobile app does not render math or the answer box yet.

## What's in this repo

| Path                                                  | What it's for                                                      |
| ----------------------------------------------------- | ------------------------------------------------------------------ |
| [`docs/index.md`](./docs/index.md)                    | The public Product Page: pitch, demo, evidence                     |
| [`INTENT.md`](./INTENT.md)                            | One-page product brief                                             |
| [`TEST_LOG.md`](./TEST_LOG.md)                        | Baseline, checks, testers, fixes                                   |
| [`docs/install.md`](./docs/install.md)                | Installing the desktop app and connecting a model                  |
| [`docs/sources.md`](./docs/sources.md)                | How tutors read and teach from your files                          |
| [`examples/tutorbot/`](./examples/tutorbot/README.md) | Walkthrough: set up a course tutor end to end                      |
| [`packages/core/src/bots/`](./packages/core/src/bots) | The Counselor and tutor prompts                                    |
| [`apps/`](./apps)                                     | The web, desktop, mobile and API apps                              |
| [`AGENTS.md`](./AGENTS.md)                            | The rules your coding agent reads first                            |
| [`.env.example`](./.env.example)                      | Where settings and API keys go. Your real `.env` stays off GitHub. |

## Working from your laptop

```bash
git clone https://github.com/gen-ai-lab-f26/TutorBot.git
cd TutorBot
```

Pull before you start (`git pull`), commit when something works, and push when you're done (`git push`).

## Running it

You need Node 24.15 or newer, pnpm, and Docker Desktop (for the Postgres database).

```bash
cp .env.example .env   # then fill in the values it asks for
pnpm install
pnpm dev               # starts the web app and API
```

## Attribution

TutorBot is independently maintained and is unaffiliated with the upstream project. It is based on [Rakazo](https://github.com/elie222/rakazo), distributed under the [Apache License 2.0](LICENSE). See [NOTICE](NOTICE) for attribution and third-party notices.
