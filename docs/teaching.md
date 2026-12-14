# How TutorBot's tutors teach

Each course gets a tutor that teaches from your own course materials. This page explains how
those tutors teach and why. The method comes from learning research and from controlled trials
of AI tutors, and it shares its core principles with the published guidance from makers of AI
tutors [16]. Sources are listed at the end.

The page separates two kinds of promise. "What a session looks like" is the method the tutor is
told to follow: a language model follows it closely but not perfectly. "What the app guarantees"
is enforced by the app itself, whatever the model does.

## The short version

You learn by doing the thinking, not by reading what the tutor wrote. So a tutor keeps its
turns short, asks you to do something in nearly every one, tells you whether you were right and
why, and brings ideas back on later days so they stick.

## What a session looks like

1. **It starts from your goal.** The tutor first works out what you need and by when: a new
   topic, homework you are stuck on, or an exam soon. With an exam tomorrow it works through the
   practice problems and topics the exam covers, most valuable first. With time to spare, it
   builds each idea and spaces your practice over several days.
2. **It finds out what you already know.** Before teaching a concept it may ask one quick
   question that has you recall or try something, unless you say you are new to it or ask to be
   taught first. Trying a question before learning the material can help you learn it, even
   when you get the question wrong [14]. It defines every symbol and term the first time it uses
   one.
3. **It teaches in small steps.** One idea per message, usually under about 150 words plus a
   worked example. Working memory is small [4], and the AI tutor that beat active-learning
   classes at Harvard was designed to manage cognitive load and to guide students through each
   part of a problem in order [12]. Our one-idea, under-150-words rule is our own way of doing
   that. For a new topic you see a worked example first, because beginners learn more from
   studying a worked solution than from struggling alone. As you improve it shows fewer steps
   and has you do more of each problem, because the extra help that serves a beginner gets in the
   way later [3].
4. **You do the thinking.** It asks you to predict, take the next step, or explain why a step
   works. Explaining to yourself helps understanding [5], though reviews rate the evidence for it
   as moderate rather than strong [1], and tutors who mostly
   prompt students to build their own answers produce as much learning as tutors who explain [8].
   Some difficulty that slows practice down is good for long-term learning [9], so when you are
   stuck it gives the smallest hint that gets you moving. Students who got answers from an
   unguarded chatbot did better during practice but 17% worse on the later exam, while students
   whose tutor gave teacher-written hints did about as well as students who never had a tutor
   [13].
5. **Every answer gets feedback.** You hear whether you were right and why. When you are wrong,
   the tutor looks for the misunderstanding behind the answer, corrects that idea, and gives you
   a new problem that tests it. Feedback that carries real information helps far more than a
   mark or a reward alone [6]. Praise goes to your reasoning and effort, not your intelligence,
   because praising ability makes people give up sooner after a mistake [11].
6. **Practice makes you recall, not recognize.** Questions ask you to produce an answer rather
   than pick one where possible, apply ideas to new cases, and mix problem types. Recalling
   something from memory makes it last far longer than rereading it [1], and mixing problem
   types teaches you to tell them apart [2]. Now and then the tutor asks how sure you are before
   giving the verdict, because people often feel they know material they cannot yet recall [1].
   Students often rate active practice as less helpful than a polished lecture even when they
   learn more from it [10], so how a session feels is a poor guide to how much it taught.
7. **You stay in charge.** You can skip, slow down, speed up or just do problems. Choice and a
   sense of progress keep people going [11]. The one thing a tutor will not do is write or solve
   graded work for you: it teaches the idea with a different problem and guides you through
   yours while you do the work.

## Lessons

A tutor's course chat is for quick questions, setup, class updates and reminders. Real teaching
on one topic happens in a **lesson**: a chat of its own beside the course chat, with a title and
a short plan the tutor keeps up to date, each step shown as done, under way or still to do.

- **Starting one.** Ask the tutor to teach you something that takes more than a few exchanges
  and it opens a lesson, or offers to, and links it in the course chat. You can also start one
  yourself with **New lesson** at the top of the course chat; the tutor begins once you write.
  Asking for a lesson that is already open sends you back to it.
- **What it knows.** A lesson is the same tutor with the same course materials, memory and record
  of what you know, so spaced review carries across lessons. It does not see the course chat, so
  the tutor carries what the lesson needs into it when it opens one.
- **Finishing.** When the goal is met the tutor finishes the lesson and posts a short summary in
  the course chat: what you can now do, what is still shaky and what to review next. You can
  also finish it yourself. A finished lesson leaves the sidebar and is listed under **Finished
  lessons** in the tutor's panel, where you can read or reopen it.
- **Limits.** A course has at most six open lessons; finish one to start another.

## What the app guarantees

- **A record of every answer.** Each answer is recorded as right on your own, right with help,
  wrong or skipped, with the misunderstanding a wrong answer showed.
- **You always see the verdict on a quiz answer.** A multiple-choice card is marked on the spot:
  the tutor writes the right option and a short reason when it asks, neither leaves the server
  until you pick, and the card then shows whether you were right, the right option and the
  reason. For a written answer the tutor has to record a result together with feedback of at
  least a sentence, and the app shows that feedback on the question's card, with "Right, with
  help." when you got there with a hint. Until a result is recorded the tutor cannot ask another
  question. It may record a question as skipped only if you have written nothing since it was
  asked, and a skipped question shows no verdict.
- **The tutor writes to you before its next question.** After you answer, a new quiz card is
  refused until the tutor has written to you in the chat since your answer. The app checks that
  it wrote, not what it wrote: whether those words say how you did is up to the model, while the
  verdict itself is on the answer's card.
- **"Explain this" holds the next question.** Every quiz card has "Explain this first", and on
  the web every tutor message has an "Explain this" button. Tap either, or answer a question
  card by saying you do not know what something in it means ("I'm not familiar with that", "what
  is redshift?", "idk what that is", also in Spanish and French), and the app refuses any new question until the
  tutor has replied and you have written back. The app recognizes only a short list of such
  phrasings; said another way, or in a chat message that is not an answer to a card, it is up to
  the tutor to record the request. A concept you asked about counts as not
  yet taught. Whether the reply explains well is up to the model.
- **You can dispute a verdict.** On the web, "I think I was right" on a wrong verdict asks the
  tutor to look again; anywhere, you can say so in the chat. If its answer key was wrong it
  corrects the result: the card shows "Corrected." and the review schedule is worked out again
  as if the answer had been recorded correctly. Whether the tutor agrees is up to the model. A
  correction is refused once a later answer on the same concept is recorded.
- **Teach-first is saved.** If you ask to be taught each concept before any question on it, the
  tutor saves that for all your tutors, and the app then refuses check questions on concepts not
  yet taught.
- **Practice follows teaching, and checks are limited.** A practice question waits until the
  tutor has marked the concept taught or you answered a check question on it correctly. The tutor
  can mark a concept taught only in a turn where it has written you an explanation since the last
  one it marked; whether that explanation teaches well is up to the model. A missed check
  means the tutor has to teach before checking that concept again, there are at most three
  checks per concept, and at most three checks in a row before the tutor teaches something. A
  concept name that differs from an existing one by a letter or two is refused, so renaming
  cannot reset these limits.
- **Graded questions go through the quiz card.** During a lesson the tutor cannot ask anything
  through a question card except a quiz, and cannot ask anything while a verdict or explanation
  is owed. A question written only as plain text in a message is not something the app can tell
  apart from "Does that make sense?", so whether such a question is graded depends on the model.
  When the tutor does grade your answer to one, the result is recorded like a card's, its next
  question waits until it has written to you, and a dispute can correct it, but no card shows
  that verdict: you hear it only in the tutor's words.
- **Spaced review, by calendar day in your time zone.** Each concept has a review date. A correct
  answer on your own on a later calendar day pushes the next review further out: 1, 3, 7, 16,
  then 35 days. A review answered more than a quarter of its gap early does not count, and
  neither does a second correct answer on the same day. Needing a hint brings the concept back
  the next day; a wrong answer makes it due again right away. The ladder is our design choice:
  it follows the finding that the best gap grows with how long you need to remember [2] and the
  advice to keep relearning a concept at widely spaced intervals after you first get it right
  [17]. Concepts you got right are reviewed too, not only the misses: dropping an item after one
  correct recall cuts what people remember a week later by more than half [1].
- **Secure means spaced.** A concept counts as secure only after correct answers on your own on
  four separate days spanning at least ten days.
- **Each lesson keeps its own question rules.** The verdict, explanation and check limits above
  apply in the chat where the question was asked, so a question owed in one lesson never holds
  up another. A lesson cannot be finished while a verdict or explanation is still owed in it.
- **Every session starts from the record.** Each time you write to a tutor it sees what is due
  for review, what you are still learning with your last mistake on each, what is secure, and
  anything it still owes you, so it can start with a few quick review questions.

## Tutors made earlier

Tutors made before a method change get the new method automatically if their instructions were
never edited, and their settings show the new text. If you edited a tutor's instructions, your
text is kept, and the current method and question rules are added after it each time the tutor
runs.

## How strong is the evidence?

The famous claim that one-to-one tutoring lifts students by two standard deviations rests on
two small studies. VanLehn's 2011 review found about 0.8 standard deviations for both human
tutors and step-by-step computer tutors, while broader reviews of controlled trials found about
0.3 to 0.4 [7]. Controlled trials of AI tutors are recent and few: one Harvard physics course
[12], one high school study in Turkey [13], and one after-school program in Nigeria [15]. The
Harvard study found gains with a tutor designed to make students work. The Nigerian program,
which paired a general-purpose AI assistant with teacher guidance, found gains of about 0.2
standard deviations in English. The Turkish study found losses when the AI simply gave answers. Results like these depend on the
design, which is why the design above follows them closely.

## Sources

1. Roediger and Karpicke (2006), "Test-enhanced learning", *Psychological Science*:
   <https://doi.org/10.1111/j.1467-9280.2006.01693.x>.
   Karpicke and Roediger (2008), "The critical importance of retrieval for learning", *Science*:
   <https://doi.org/10.1126/science.1152408>.
   Dunlosky et al. (2013), "Improving students' learning with effective learning techniques":
   <https://doi.org/10.1177/1529100612453266>.
2. Cepeda et al. (2008), "Spacing effects in learning", *Psychological Science*:
   <https://doi.org/10.1111/j.1467-9280.2008.02209.x>.
   Rohrer and Taylor (2007), "The shuffling of mathematics problems improves learning",
   *Instructional Science*: <https://doi.org/10.1007/s11251-007-9015-8>.
3. Worked examples, fading and the expertise-reversal effect (Sweller, Renkl, Kalyuga):
   <https://openlearning.mit.edu/mit-faculty/research-based-learning-findings/worked-and-faded-examples>.
   Kalyuga et al. (2003), "The expertise reversal effect": <https://doi.org/10.1207/S15326985EP3801_4>.
4. Sweller (2010), "Element interactivity and intrinsic, extraneous, and germane cognitive load":
   <https://doi.org/10.1007/s10648-010-9128-5>.
5. Chi et al. (1994), "Eliciting self-explanations improves understanding":
   <https://doi.org/10.1207/s15516709cog1803_3>.
6. Wisniewski, Zierer and Hattie (2020), "The power of feedback revisited":
   <https://doi.org/10.3389/fpsyg.2019.03087>.
   Black and Wiliam (1998), "Inside the black box": <https://kappanonline.org/?p=121546>.
7. VanLehn (2011), "The relative effectiveness of human tutoring, intelligent tutoring systems,
   and other tutoring systems": <https://doi.org/10.1080/00461520.2011.611369>.
   Von Hippel, "Two-sigma tutoring: separating science fiction from science fact":
   <https://www.educationnext.org/two-sigma-tutoring-separating-science-fiction-from-science-fact/>.
8. Chi et al. (2001), "Learning from human tutoring": <https://doi.org/10.1207/s15516709cog2504_1>.
   Merrill et al. (1995), "Tutoring: guided learning by doing":
   <https://doi.org/10.1207/s1532690xci1303_1>.
   Lepper's INSPIRE model of expert tutors (secondary summary):
   <https://tll.mit.edu/teaching-resources/how-to-teach/facilitate-office-hours>.
9. Bjork and Bjork, desirable difficulties:
   <https://www.psychologicalscience.org/observer/desirable-difficulties>.
10. Deslauriers et al. (2019), students rate active learning lower though they learn more:
    <https://doi.org/10.1073/pnas.1821936116>.
11. Mueller and Dweck (1998), praise for intelligence: <https://doi.org/10.1037/0022-3514.75.1.33>.
    Ryan and Deci (2000), self-determination theory: <https://doi.org/10.1037/0003-066X.55.1.68>.
12. Kestin et al. (2025), "AI tutoring outperforms in-class active learning", *Scientific Reports*:
    <https://doi.org/10.1038/s41598-025-97652-6>.
13. Bastani et al. (2025), "Generative AI without guardrails can harm learning", *PNAS*:
    <https://doi.org/10.1073/pnas.2422633122>.
14. Richland, Kornell and Kao (2009), "The pretesting effect":
    <https://doi.org/10.1037/a0016496>.
15. De Simone et al. (2025), AI tutoring in Nigeria, World Bank working paper 11125:
    <https://doi.org/10.1596/1813-9450-11125>.
16. Published design principles for AI tutors, read as design guidance rather than evidence:
    Google LearnLM
    (<https://blog.google/outreach-initiatives/education/google-learnlm-gemini-generative-ai/>),
    OpenAI study mode (<https://openai.com/index/chatgpt-study-mode/>) and Anthropic's learning
    mode (<https://www.anthropic.com/news/introducing-claude-for-education>).
17. Rawson and Dunlosky (2011), "Optimizing schedules of retrieval practice for durable and
    efficient learning": <https://doi.org/10.1037/a0023956>.
