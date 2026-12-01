/** A first name worth greeting by: the first word of a name that is not an email address. */
function firstName(name: string | null | undefined): string | undefined {
  const first = name?.trim().split(/\s+/)[0];
  return first && !first.includes("@") ? first : undefined;
}

/** The Counselor's first message to a new learner: who it is, what it does, and where to start. */
export function collegeCounselorGreeting(name?: string | null): string {
  const hello = firstName(name)
    ? `Hi ${firstName(name)}, I'm your Counselor.`
    : "Hi, I'm your Counselor.";
  return [
    `${hello} I'm your academic advisor here in TutorBot, and I work in the background between our chats.`,
    "Here's what I do for you:\n\n- Set up a tutor for each of your classes that teaches from your own course materials\n- Keep track of deadlines, exams and grades so nothing slips\n- Plan your study time around your classes and remind you when it's time to study\n- Help with choosing classes, majors and career paths",
    "To get started, which college do you attend, and what classes are you taking this term?",
  ].join("\n\n");
}
