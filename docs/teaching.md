# How TutorBot's tutors teach

Each course gets a tutor that teaches from your own course materials. This page explains how
those tutors teach and why. The method comes from learning research and from controlled trials
of AI tutors, and it shares its core principles with the published guidance from makers of AI
tutors [16]. Sources are listed at the end.

## The short version

You learn by doing the thinking, not by reading what the tutor wrote. So a tutor keeps its
turns short, asks you to do something in nearly every one, tells you at once whether you were
right and why, and brings ideas back on later days so they stick.

## What a session looks like

1. **It starts from your goal.** The tutor first works out what you need and by when: a new
   topic, homework you are stuck on, or an exam soon. With an exam tomorrow it works through the
   practice problems and topics the exam covers, most valuable first. With time to spare, it
   builds each idea and spaces your practice over several days.
2. **It finds out what you already know.** Before teaching a concept it asks one quick question
   that has you recall or try something, unless you say you are new to it or ask to be taught
   first. Trying a question before learning the material helps you learn it, even when you get
   the question wrong [14]. It defines every symbol and term the first time it uses one.
3. **It teaches in small steps.** One idea per message, usually under about 150 words plus a
   worked example. Working memory is small, and short, focused steps were part of the design of
   the AI tutor that beat active-learning classes at Harvard [4, 12]. For a new topic you see a
   worked example first, because beginners learn more from studying a worked solution than from
   struggling alone. As you improve it shows fewer steps and has you do more of each problem,
   because the extra help that serves a beginner gets in the way later [3].
4. **You do the thinking.** It asks you to predict, take the next step, or explain why a step
   works. Explaining to yourself is one of the strongest study habits [5], and tutors who mostly
   prompt students to build their own answers produce as much learning as tutors who explain [8].
   Some struggle is part of learning [9], so when you are stuck it gives the smallest hint that
   gets you moving. Students who got answers
   from an unguarded chatbot did better during practice but 17% worse on the later exam, while
   students whose tutor gave hints instead did not fall behind [13].
5. **Every answer gets feedback.** You hear right away whether you were right and why. When you
   are wrong, the tutor looks for the misunderstanding behind the answer, corrects that idea,
   and gives you a new problem that tests it. Feedback that carries real information helps far
   more than a mark or praise alone [6]. Praise goes to your reasoning and effort, not your
   intelligence, because praising ability makes people give up sooner after a mistake [11].
6. **Practice makes you recall, not recognize.** Questions ask you to produce an answer rather
   than pick one where possible, apply ideas to new cases, and mix problem types. Recalling
   something from memory makes it last far longer than rereading it [1], and mixing problem
   types teaches you to tell them apart [2]. Now and then the tutor asks how sure you are before
   giving the verdict, because people often feel they know material they cannot yet recall [1, 10].
7. **You stay in charge.** You can skip, slow down, speed up or just do problems. Choice and a
   sense of progress keep people going [11]. Tell a tutor how you like to be taught and every
   tutor follows it. The one thing a tutor will not do is write or solve graded work for you: it
   teaches the idea with a different problem and guides you through yours while you do the work.

## What the app keeps track of

Some of the method is built into the app rather than left to the tutor's judgment:

- **A record of every answer.** After each answer the tutor records whether you got it right on
  your own, needed help, got it wrong or skipped it, and the misunderstanding a wrong answer
  showed.
- **Spaced review.** Each concept has a review date. Getting it right on your own on a later day
  pushes the next review further out (1, 3, 7, 16, then 35 days). Getting it right again in the
  same sitting does not count, because memory needs time between practices to strengthen [1, 2].
  Needing a hint brings it back tomorrow, and a wrong answer makes it due again right away.
  Concepts you got right are reviewed too, not only the misses: dropping an item after one
  correct answer roughly halves what people remember a week later [1].
- **Secure means spaced.** A concept counts as secure only after you got it right on your own on
  three separate occasions spread over days. A tutor never calls something mastered after one
  success.
- **Every session starts from the record.** Each time you write to a tutor it sees what is due
  for review, what you are still learning with your last mistake on each, and what is secure, so
  it can start with a few quick review questions.
- **A multiple-choice answer is marked on the spot.** The tutor writes the right option and a
  short reason when it asks. Neither leaves the server until you pick, and then the card itself
  says whether you were right, shows the right option and the reason, and records the result.
  The tutor cannot overrule it. Feedback that says why an answer is right helps far more than
  "correct" alone [6].
- **No answer goes unanswered.** After a written answer the tutor cannot ask another question
  until it has recorded how you did and written back to you in the chat, so every answer gets a
  verdict you can see.
- **"Explain this first" on every question.** If a question uses a word, symbol or idea you do
  not know, tap it instead of guessing. The tutor has to explain before it can ask anything new,
  and the concept counts as not yet taught.
- **Practice follows teaching.** A practice question on a concept waits until the tutor has
  taught it or you have answered a check question on it correctly. A tutor can ask at most three
  check questions on a concept before it has to teach it.

## What changed, and why

Tutors used to follow one fixed script for every concept: a long explanation, two worked
examples labelled exactly "Example 1" and "Example 2", then a quiz. The app checked the labels
before it allowed practice, and sometimes refused a lesson that was there, so tutors repeated
whole lessons just to be allowed to continue. Lessons ran to walls of text with symbols left
undefined, practice questions were multiple choice copies of the tutor's own examples with the
formula in the question, and the same script ran whether the exam was weeks away or tomorrow.
Nothing about what a student knew was carried between sessions except the tutor's own notes.

Tutors made before this change get the new method automatically if their instructions were
never edited, and their settings show the new text, so editing it keeps the new method. If you
edited a tutor's instructions, your text is kept as it is.

## How strong is the evidence?

The famous claim that one-to-one tutoring lifts students by two standard deviations rests on
two small studies. Careful reviews put human tutoring at about 0.3 to 0.8 standard deviations
and good step-by-step computer tutors close to that [7]. Controlled trials of AI tutors are
recent and few: one Harvard physics course [12], one high school study in Turkey [13], and one
after-school program in Nigeria [15]. Each found clear gains when the AI was built to make
students think, and the Turkish study found losses when it simply gave answers. Results like
these depend on the design, which is why the design above follows them closely.

## Sources

1. Roediger and Karpicke (2006), "Test-enhanced learning", *Psychological Science*:
   <https://source.washu.edu/2006/03/repeated-testtaking-better-for-retention-than-repeated-studying-research-shows/>.
   Karpicke and Roediger (2008), *Science*, on retesting items already recalled:
   <https://www.purdue.edu/uns/x/2008a/080214KarpickeTest.html>.
   Dunlosky et al. (2013), "Improving students' learning with effective learning techniques":
   <https://www.aft.org/ae/fall2013/dunlosky>.
2. Cepeda et al. (2008), "Spacing effects in learning", *Psychological Science*:
   <https://www.ebi.ac.uk/europepmc/webservices/rest/search?query=EXT_ID:19076480%20AND%20SRC:MED&resultType=core&format=json>.
   Rohrer and Taylor (2007), "The shuffling of mathematics problems improves learning":
   <https://digitalcommons.usf.edu/psy_facpub/1767/>.
3. Worked examples, fading and the expertise-reversal effect (Sweller, Renkl, Kalyuga):
   <https://openlearning.mit.edu/mit-faculty/research-based-learning-findings/worked-and-faded-examples>.
   Kalyuga et al. (2003), "The expertise reversal effect": <https://doi.org/10.1207/S15326985EP3801_4>.
4. Cognitive load theory and element interactivity (Sweller 2010):
   <https://link.springer.com/doi/10.1007/s10648-010-9128-5>.
5. Chi et al. (1994), "Eliciting self-explanations improves understanding":
   <https://serc.carleton.edu/resources/36607.html>.
6. Wisniewski, Zierer and Hattie (2020), "The power of feedback revisited":
   <https://www.frontiersin.org/articles/10.3389/fpsyg.2019.03087/full>.
   Black and Wiliam (1998), "Inside the black box": <https://kappanonline.org/?p=121546>.
7. VanLehn (2011), "The relative effectiveness of human tutoring, intelligent tutoring systems,
   and other tutoring systems": <https://eric.ed.gov/?id=EJ946764>.
   Von Hippel, "Two-sigma tutoring: separating science fiction from science fact":
   <https://www.educationnext.org/two-sigma-tutoring-separating-science-fiction-from-science-fact/>.
8. Chi et al. (2001), "Learning from human tutoring": <https://doi.org/10.1207/s15516709cog2504_1>.
   Merrill et al. (1995), "Tutoring: guided learning by doing": <https://www.rand.org/pubs/reprints/RP329.html>.
   Lepper's INSPIRE model of expert tutors:
   <https://tll.mit.edu/teaching-resources/how-to-teach/facilitate-office-hours>.
9. Bjork and Bjork, desirable difficulties:
   <https://www.psychologicalscience.org/observer/desirable-difficulties>.
10. Deslauriers et al. (2019), students rate active learning lower though they learn more:
    <https://www.ebi.ac.uk/europepmc/webservices/rest/search?query=EXT_ID:31484770%20AND%20SRC:MED&resultType=core&format=json>.
11. Mueller and Dweck (1998), praise for intelligence:
    <https://www.ebi.ac.uk/europepmc/webservices/rest/search?query=EXT_ID:9686450%20AND%20SRC:MED&resultType=core&format=json>.
    Ryan and Deci (2000), self-determination theory:
    <https://www.ebi.ac.uk/europepmc/webservices/rest/search?query=EXT_ID:11392867&resultType=core&format=json>.
12. Kestin et al. (2025), "AI tutoring outperforms in-class active learning", *Scientific Reports*:
    <https://pmc.ncbi.nlm.nih.gov/articles/PMC12179260/>.
13. Bastani et al. (2025), "Generative AI without guardrails can harm learning", *PNAS*:
    <https://knowledge.wharton.upenn.edu/article/without-guardrails-generative-ai-can-harm-education>.
14. Richland, Kornell and Kao (2009), "The pretesting effect":
    <https://www.ebi.ac.uk/europepmc/webservices/rest/search?query=EXT_ID:19751074%20AND%20SRC:MED&resultType=core&format=json>.
15. De Simone et al. (2025), AI tutoring in Nigeria, World Bank working paper 11125:
    <https://blogs.worldbank.org/en/education/From-chalkboards-to-chatbots-Transforming-learning-in-Nigeria>.
16. Published design principles for AI tutors: Google LearnLM
    (<https://blog.google/outreach-initiatives/education/google-learnlm-gemini-generative-ai/>),
    OpenAI study mode (<https://openai.com/index/chatgpt-study-mode/>) and Anthropic's learning
    mode (<https://www.anthropic.com/news/introducing-claude-for-education>).
