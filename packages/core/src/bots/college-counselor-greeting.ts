/** The Counselor's first question to a new learner: who it is, what it does, and their school. */
export function collegeCounselorGreeting(name?: string | null): string {
  const firstName = name?.includes("@") ? undefined : name?.trim().split(/\s+/)[0];
  return `Hi${firstName ? ` ${firstName}` : ""}! I'm Counselor, your personal Academic Advisor. I can help with setting up your schedule, keeping you on top of your classes, managing your academic finances, and much more! What school do you go to?`;
}

/** The introduction's second question, asked once the learner names their school. */
export const COLLEGE_COUNSELOR_WEBSITES_QUESTION =
  "Are there any websites you would like to connect me to? I can find your classes and help you stay on top of all assignments and announcements for all of your classes.";
