# TutorBot

TutorBot is an independent class project for college students: a separate AI tutor for each course, plus a Counselor that manages them. Tutors teach from your own course materials, cite the page or slide they used, and check your understanding as you go.

## Download and install

Get the desktop app for macOS, Windows or Linux from the [Releases page](https://github.com/carltonking/TutorBot/releases). The [install guide](docs/install.md) covers opening the unsigned beta, Docker, and connecting a model.

## What it does

- **Counselor.** Your academic advisor. It sets up a tutor for each class with a brief on the course, signs in to school portals on the tutors' behalf, tracks deadlines and grades, plans daily study sessions from your calendar, and watches connected email for anything school related.
- **Course tutors.** Each tutor teaches one course. It explains a concept with two worked examples before asking about it, gives a verdict on every answer, and diagnoses a miss before moving on. The app enforces the order: a tutor cannot quiz on a concept it has not taught.
- **Sources.** Upload files or whole folders to a tutor (PDF, PowerPoint, Word, HTML, text, Markdown, CSV). New files are read and reviewed automatically, and the tutor teaches only from them. See [Sources](docs/sources.md).
- **Questions you can answer in place.** Practice questions show buttons or a short answer box with a live LaTeX preview, and math renders throughout the chat.
- **Shared teaching preferences.** Tell any tutor how you like to learn, and every tutor follows it, including ones created later.

## Try it

Follow the [course tutor walkthrough](examples/tutorbot/README.md). Scanned pages in uploaded files are not read yet, and the mobile app does not render math or the answer box yet.

## Attribution

TutorBot is independently maintained and is unaffiliated with the upstream project. It is based on [Rakazo](https://github.com/elie222/rakazo), distributed under the [Apache License 2.0](LICENSE). See [NOTICE](NOTICE) for attribution and third-party notices.
