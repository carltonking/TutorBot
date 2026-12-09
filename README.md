# TutorBot

> **One line:** For college students juggling several courses: a separate AI tutor for each class that teaches from your own course materials, plus a Counselor that manages them.

- **Team:** Carlton King
- **Product Page:** https://gen-ai-lab-f26.github.io/TutorBot/
- **Live app or demo:** Desktop app, beta v0.17.24 ([download page](https://gen-ai-lab-f26.github.io/TutorBot/download/))

## Start here

1. **Download the app** for your computer:

   | Computer                     | Download                                                                                                                            |
   | ---------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
   | Mac (Apple silicon or Intel) | [TutorBot-0.17.24-universal.dmg](https://github.com/carltonking/TutorBot/releases/download/v0.17.24/TutorBot-0.17.24-universal.dmg) |
   | Windows 10 or newer          | [TutorBot-Setup-0.17.24.exe](https://github.com/carltonking/TutorBot/releases/download/v0.17.24/TutorBot-Setup-0.17.24.exe)         |
   | Linux                        | [TutorBot-0.17.24.AppImage](https://github.com/carltonking/TutorBot/releases/download/v0.17.24/TutorBot-0.17.24.AppImage)           |

2. **Follow the [install guide](docs/install.md):** opening the unsigned beta, Docker, and connecting a model.
3. **Try the [course tutor walkthrough](examples/tutorbot/README.md)** to set up your first tutor.

Other versions are on the [Releases page](https://github.com/carltonking/TutorBot/releases).

## What it does

- **Counselor.** Your academic advisor. It sets up a tutor for each class with a brief on the course, signs in to school portals on the tutors' behalf, tracks deadlines and grades, plans daily study sessions from your calendar, and watches connected email for anything school related.
- **Course tutors.** Each tutor teaches one course. It explains a concept with two worked examples before asking about it, gives a verdict on every answer, and diagnoses a miss before moving on. The app enforces the order: a tutor cannot quiz on a concept it has not taught.
- **Sources.** Upload files or whole folders to a tutor (PDF, PowerPoint, Word, HTML, text, Markdown, CSV). New files are read and reviewed automatically, and the tutor teaches only from them, citing the page or slide it used. See [Sources](docs/sources.md).
- **Questions you can answer in place.** Practice questions show buttons or a short answer box with a live LaTeX preview, and math renders throughout the chat.
- **Dashboard and School sites.** Save your school sites once and the Counselor syncs them into one list of courses and what is due, overdue or done, every 2 hours and when you open it. A site you sign in to with Google or your school's SSO is saved by its address only, and you sign in when the Counselor hands you its browser.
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
