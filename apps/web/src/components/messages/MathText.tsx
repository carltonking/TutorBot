import { ChatMarkdown } from "@rakazo/chat-ui/web";
import { hasMath } from "./math-answer";

/**
 * Plain text that typesets any $...$ formula in it, and otherwise stays exactly as written. It
 * flows in the line around it unless `block` lets a formula take a line of its own.
 */
export function MathText({ children, block = false }: { children: string; block?: boolean }) {
  return hasMath(children) ? (
    <ChatMarkdown inline={!block}>{children}</ChatMarkdown>
  ) : (
    <>{children}</>
  );
}
