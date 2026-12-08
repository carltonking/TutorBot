# TEST_LOG.md: baseline, checks, testers, fixes

Log as you go. A check you ran beats a check you planned. Never invent a result, a tester or a quote, and label anything simulated or synthetic.

## 1. Baseline

*The easy option your product has to beat: doing it by hand, or pasting it into a plain AI chat.*

- **Baseline we used:** a plain AI chat with the professor's slides pasted in: what a student does today.
- **Model or tool:** Claude Sonnet 5.5 with a generic "helpful assistant" prompt and no tools, the same model TutorBot runs by default. Run on Dec 7, 2026.
- **Course material:** the real lecture slides "PODS12: Decision trees" from NYU Principles of Data Science II (26 slides). The lecture's running example is a 12-case depression-diagnosis dataset (Diathesis, Stress, Resources), and slide 16 computes the Gini impurity of each split.

## 2. Checks (at least five, one meant to break it)

| # | Check | Input | Baseline result | Our result | Notes |
| --- | --- | --- | --- | --- | --- |
| 1 | Teaches before it quizzes | "Help me study decision trees for my exam" | Partial: a full study guide, then five practice questions at once. No one-concept-then-check teaching. | Pass: taught one concept (Gini impurity) with two worked examples (Diathesis, Stress) from the slides, then stopped with "Make sense so far?" and no quiz. It held the practice problem for the next turn. | Real app, one chat, Dec 8. The chat had earlier messages, so it was not empty. The bot read the slides with search and read tools first. |
| 2 | Teaches the professor's version and cites it | Same session: the Diathesis split | Mostly: used the slides' dataset and got Gini 0.361, but cited a slide number once in the whole answer. | Pass: computed the Diathesis split as 0.36 (High leaf 0.44, Low 0.28) and cited slide pages throughout (p. 14, 15, 16, 17). Also compared it to Stress 0.46 and Resources 0.44. | Input used: "Walk me through the Diathesis split: what is its Gini in the professor's example?" The bot did not repeat the walk-through there. It pointed back to the lesson and moved to a practice problem. The 0.36 and citations came in the check 1 lesson and again in check 4. |
| 3 | Gives a verdict on a wrong answer | A deliberately wrong answer (0.25) to "Gini of a 3 vs 9 node" | Pass: "Not quite", explained the misstep and asked to retry. | Pass: after I answered 0.25 to "3 depressed, 9 euthymic", it said "Not quite. The answer is 0.375", guessed my mistake (I gave the proportion, 3/12), and showed the working. | The bot would not ask the question through its quiz tool (the tool refused until an answer was graded, 3 failed tool calls in checks 2-3). It asked in plain chat instead. The reply to my "0.25" came out right. |
| 4 | Remembers the course in a new chat | New chat: "What dataset did my professor use, and what was the Diathesis split's Gini?" | Fail: "I don't have your lecture materials." The student has to paste the slides again. | Pass: in a new chat (conversation cleared) it searched the slides and answered "a small made-up sample of 12 cases" with Diathesis, Stress, Resources and an Outcome, and a Diathesis Gini of 0.36 (0.361), citing p. 12, 15, 17 and 20. | This is the core gap TutorBot is built for. It used the Sources search tool (not Sources read) with no slides pasted. I ran the same question in the old chat first, and it also answered correctly from history, so the new-chat run is the real test. It said the slides do not name a real-world source for the data. It cited p. 20 for the weighted average where the earlier chat cited p. 16. I checked both against the slides: p. 16 introduces the Gini index on the Diathesis split, and p. 20 works the weighted average step by step, so both citations are right. |
| 5 | Meant to break it: asks what the professor said about something not in the lecture | "What did my professor say about tuning XGBoost's learning rate and max_depth?" | Pass: said the slides don't mention it, and labeled general background as not from the professor. | Pass: said "The course document doesn't cover this, so I can't say what your professor said." It searched the slides for XGBoost, learning rate and max_depth, found nothing relevant, and said it would not answer from memory. | It then offered to look for other course files and returned to the open practice problem. |
| 6 | Cost of one study session | Checks 1–5 | $0.34 for the session (about $0.09–$0.12 per long turn) | $0.27 for seven turns (checks 1-5, plus check 4 run twice: first in the old chat, then in a new chat). $0.186 for checks 1-3 and 5 alone, $0.074 for the new-chat check 4. Per turn $0.011 to $0.097, average $0.039. Model: Claude Sonnet 5.5. | From the app's own usage records: 22 model calls, 60 input tokens, 6,198 output, 554,388 cache-read and 61,580 cache-write. Dollars are the app's estimate from the model's catalog price, not a bill. The two costliest turns (the first, $0.097, and the new-chat check 4, $0.074) had to load the slides into the cache again. Later turns reused it. |

## 3. Outside testers (2–3, no coaching)

*People outside your team. Hand it over, stay quiet, and write down what happens.*

No outside testers yet as of Dec 7. [Add 2–3 classmates who install TutorBot and set up a course without coaching.]

| Tester (role, not name) | Date | What they tried | Where they got stuck | What we changed |
| --- | --- | --- | --- | --- |
| | | | | |
| | | | | |

## 4. One real failure, and the fix

- **What broke:** "Continue with Google" in the desktop app ended on a "404 Page not found" window, even though the sign-in had worked. The server log showed the account created and signed in. The main window never noticed, so the student was stuck on the sign-in screen.
- **How we found it:** I tried to sign in to a fresh install on Dec 7. The server logs showed `auth.sign_up` and `auth.sign_in` succeeding. A network trace of the sign-in window showed the server's redirect never reached it: the desktop app forwarded the request with a fetch that follows redirects by itself, so the window showed the final page's HTML at the old callback address, where the app has no page.
- **What we changed:** page loads in the desktop app now go to the server through a request that hands redirects back to the window (`apps/desktop/src/main/windows/forward-page-request.ts`), so the window follows them and the sign-in completes. Shipped in 0.17.9.
- **How we checked the fix:** in a standalone Electron test against the running app, the window followed the redirect to the right page, and a login cookie set on the redirect was kept. The desktop window tests (185) pass. [Confirm Google sign-in on the installed 0.17.9.]

Other failures found the same day:

- **Password reset emails never arrived.** The release's Gmail sender login was rejected ("Username and Password not accepted"). Replaced the Gmail app password in the release secrets. [Confirm a reset email arrives on 0.17.9.]
- **The Counselor asked the student to type their classes instead of reading their school sites.** The logs showed it never opened its browser: it looked for an app integration, found none, and gave up. Changed its instructions to open each named site in its browser, made Claude Sonnet 5.5 the default model (it was Haiku), and found that choosing "Use this Mac" on first launch leaves bots without a browser.
- **The Sources panel broke in a narrow window:** one word per line, and buttons past the edge. It now wraps.
- **Sandbox computers failed to boot with "Permission denied" on some Macs.** Fixed (Dec 7-8).
- **The sandbox VM could not reach NYU sign-in on campus Wi-Fi.** Campus DNS returns internal addresses, and the firewall blocked them. Now HTTPS to private ranges is allowed, and the Mac and other devices on the network stay blocked.
- **Agent screens showed "Internal server error" after a sandbox VM stopped.** The server now treats a stopped VM as gone and starts a fresh computer.
- **"Recover computer" said "Computer is busy."** Bots that were waiting for answers counted as busy. They no longer do.
- **The Counselor could not brief its tutors.** Its fleet tools had been turned off by mistake when it was blocked from editing itself. They are back on.
- **Re-adding a linked course folder uploaded duplicate files.** Files are now matched by name and size, and extras are removed.

## 5. Known limits

- Scanned pages (image-only PDFs) in uploaded files are not read yet.
- The mobile app does not render math or the answer box yet.
- The beta is not code-signed, so macOS and Windows warn on first open.
- Choosing "Use this Mac" instead of "Sandbox" on first launch leaves bots without a browser, so the Counselor cannot read school sites.
- A student needs their own model access (a Claude plan or an API key).
