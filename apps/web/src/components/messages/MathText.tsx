import { ChatMarkdown } from "@rakazo/chat-ui/web";
import { hasMath } from "./math-answer";

/** Plain text that typesets any $...$ formula in it, and otherwise stays exactly as written. */
export function MathText({ children }: { children: string }) {
  return hasMath(children) ? <ChatMarkdown>{children}</ChatMarkdown> : <>{children}</>;
}
