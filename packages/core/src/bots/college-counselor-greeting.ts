/** The Counselor's first message to a new learner: who it is, what it does, and their name. */
export function collegeCounselorGreeting(): string {
  return [
    "Hi, I'm your Counselor. I'm your academic advisor here in TutorBot, and I work in the background between our chats.",
    "Here's what I do for you:\n\n- Set up a tutor for each of your classes that teaches from your own course materials\n- Keep track of deadlines, exams and grades so nothing slips\n- Plan your study time around your classes and remind you when it's time to study\n- Help with choosing classes, majors and career paths",
    "To get started, what's your name?",
  ].join("\n\n");
}
