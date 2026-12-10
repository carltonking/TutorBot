import type { MessageBlock, ThreadMessage } from "@rakazo/contracts";
import { QUIZ_EXPLAIN_FIRST_ACTION_ID } from "@rakazo/contracts";
import { BOT } from "./thread-fixture";

// A math-heavy tutoring chat over fake data: long replies, answered and open quiz cards, and the
// learner's own formula, so width and math rendering can be judged in one place.

let seq = 100;
function message(role: ThreadMessage["role"], blocks: MessageBlock[]): ThreadMessage {
  seq += 1;
  return {
    id: `tutoring-${seq}`,
    threadId: "thread-1",
    seq,
    role,
    blocks,
    ...(role === "bot" ? { botId: BOT.botId } : {}),
    createdAt: new Date(Date.UTC(2026, 9, 26, 10, seq - 100)).toISOString(),
  };
}
const user = (text: string) => message("user", [{ kind: "text", text }]);
const say = (text: string) => message("bot", [{ kind: "text", text }]);
const quiz = (block: Omit<Extract<MessageBlock, { kind: "ask" }>, "kind">) =>
  message("bot", [{ kind: "ask", ...block }]);
const explainFirst = { id: QUIZ_EXPLAIN_FIRST_ACTION_ID, label: "Explain this first" };

export const tutoringMessages: ThreadMessage[] = [
  quiz({
    text: "Problem 1: a candle is twice as luminous as believed. By what factor do you multiply the distances you derived?",
    status: "answered",
    answer: "b",
    actions: [
      { id: "a", label: "$\\sqrt{2}$" },
      { id: "b", label: "$\\frac{1}{\\sqrt{2}}$" },
      { id: "c", label: "$2$" },
      explainFirst,
    ],
    quizVerdict: {
      correct: false,
      answer: "$\\sqrt{2}$",
      explanation:
        "Not quite: flux falls as $\\frac{L}{4\\pi d^2}$, so a brighter candle at the same flux sits farther away, by $\\sqrt{2}$.",
    },
  }),
  quiz({
    text: "Fill in the blank: the distance factor is $\\sqrt{?}$. What goes in the blank, and is the factor bigger or smaller than 1?",
    status: "answered",
    answer: "2, bigger than 1",
    quizVerdict: {
      correct: true,
      answer: "",
      explanation:
        "Correct: the factor is $\\sqrt{2} \\approx 1.4$, bigger than 1. You got there after a hint, so we will review it later.",
    },
  }),
  user(
    "Can you explain redshift first? I wrote $\\sqrt{\\frac{4L}{4\\pi B}}$ but I'm not sure why.",
  ),
  say(
    [
      "I'll go through each term.",
      "**Quasar:** an extremely bright, very distant object powered by a huge black hole. Its light has traveled for billions of years to reach us, so it shows us the early universe. For this problem, treat it as a far-away light source.",
      "**Redshift $z$:** how much the light's wavelength got stretched on its way to us. Its definition is\n$z = \\frac{\\lambda_{\\text{obs}} - \\lambda_{\\text{em}}}{\\lambda_{\\text{em}}}$\nwhere $\\lambda_{\\text{em}}$ is the wavelength when the light left the quasar and $\\lambda_{\\text{obs}}$ is the wavelength we measure. The stretch factor is $1 + z$, so $z = 4$ means the wavelength grew to $1 + 4 = 5$ times its original value.",
      "**Scale factor:** today $a = 1$. Light stretches by the same factor as space, so the size then, as a fraction of today's, is $a = \\frac{1}{1+z}$ (from Concept 2).",
      "Over a long trip the total stretch adds up every small step, which is why cosmologists write the distance as an integral:",
      "$$D_C = \\frac{c}{H_0} \\int_0^z \\frac{dz'}{\\sqrt{\\Omega_m (1+z')^3 + \\Omega_\\Lambda}}$$",
      "1. The stretch factor is $1 + z = 3$, so space is 3 times bigger today.\n2. Then the universe was $1/3$ of its present size, so $a = 1/3$.",
      "Does that clear it up? Tell me when you're ready and I'll ask the question again.",
    ].join("\n\n"),
  ),
  user("Yes, ask me again."),
  quiz({
    text: "Problem 2: quasars are observed with redshift $z = 4$. How large was the universe then, compared to now?",
    status: "pending",
    actions: [
      { id: "a", label: "$\\frac{1}{4}$ of its present size" },
      { id: "b", label: "$\\frac{1}{5}$ of its present size" },
      { id: "c", label: "$\\sum_{n=1}^{4} \\frac{1}{n}$ times its present size" },
      explainFirst,
    ],
  }),
];
