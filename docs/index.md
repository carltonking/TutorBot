# TutorBot

An AI tutor for every class a college student takes: each one teaches from that course's own slides and readings, and a Counselor keeps them on track and watches deadlines.

[See it work](#see-it-work) · [Try it](https://gen-ai-lab-f26.github.io/TutorBot/download/) · [Code](https://github.com/gen-ai-lab-f26/TutorBot)

## Who it's for

**The person:** NYU students who have trouble studying, starting with me and the classmates I've talked to. Everyone says "learn with AI", but no one shows you how, and office hours are too packed to get real time with the professor.

**Today:** a student pastes questions into a general chatbot. They upload the slides again for every question, get answers drawn from the web instead of what the professor taught, and receive the answer instead of being taught. The chatbot never remembers how they study.

**With TutorBot:** the student uploads each course's materials once. The course's tutor teaches from those files with citations, explains before it quizzes, and adapts to how the student learns. The Counselor plans study sessions and flags deadlines.

## See it work

![TutorBot teaching from a course's own slides](demo.png)

[Watch our 90-second demo video](https://example.com) (add the link before December 8)

## How it works

1. **In:** the student uploads a course's slides, readings and notes (PDF, PowerPoint, Word and more) to that course's tutor. New files are read and reviewed automatically.
2. **The AI:** the tutor finds the relevant material by meaning and by keywords, explains the concept with two worked examples, and cites the page or slide.
3. **What code checks:** the app refuses to let a tutor quiz on a concept until it has explained it with Example 1 and Example 2 and recorded it as taught. The app also makes the tutor say Correct or Not quite, with the right answer, before its next question. A model on its own skips straight to quizzing or moves on without a verdict.
4. **Where a person approves:** anything that leaves the app (sending or deleting email, spending money) waits for the student's approval. The student signs in to school portals personally, and the bot never handles passwords.
5. **Out:** a student who has been taught the material their professor taught, practiced it, and been told exactly where they went wrong.

## Evidence

Baseline: [plain AI chat]. The full log is in [TEST_LOG.md](https://github.com/gen-ai-lab-f26/TutorBot/blob/main/TEST_LOG.md).

| Check | Baseline | TutorBot |
| --- | --- | --- |
| [Check 1] | [Pass or fail] | [Pass or fail] |
| [Check 2] | [Pass or fail] | [Pass or fail] |
| [Check 3] | [Pass or fail] | [Pass or fail] |
| [Check 4] | [Pass or fail] | [Pass or fail] |
| [Check 5, meant to break it] | [Pass or fail] | [Pass or fail] |

### Outside testers

[What two or three people outside the team did when given it without coaching, and where they got stuck.]

### What broke, and what we changed

[One real failure, how it was found, and the fix.]

## What it costs

**Per run:** [$0.00], measured by [how it was measured].

**At 50 users:** [Estimate for a week of real use.] Hosting is $0: TutorBot runs on each student's own computer.

## Our call

**[Ready for real users / Needs another round / Stop here]**

[Two or three sentences on why, pointing to the evidence.]

## Build log

### Ideation & build studio · November 24

Started from a fork of the open-source Rakazo agent app and turned it into TutorBot: rebranded it, and added course tutors and a Counselor that creates them (Nov 29–30).

### Build studio · December 1

Tutors now teach before quizzing and give a verdict on every answer, both enforced in code. Added course sources with automatic review, search by meaning, rendered math, and the Counselor's study planning and email watching. Shipped the first downloadable beta for Mac, Windows and Linux.

### Final demo · December 8

[What shipped, and what we would do next.]

## Who did what

Carlton King: everything (solo project).

Models and tools used: [Claude model used by the tutors], Claude Code for building, Rakazo (open source, Apache 2.0) as the starting codebase.
