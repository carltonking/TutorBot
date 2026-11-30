import type { MessageBlock } from "@rakazo/contracts";

type BrowserFirstStep =
  | { name: "browser_snapshot"; args: Record<string, never> }
  | { name: "browser_navigate"; args: { url: string } };

/** Explicit commands are taken only from the current user's text, never from page content. */
export function browserFirstStep(
  blocks: readonly MessageBlock[] | undefined,
  handedBack: boolean,
): BrowserFirstStep | undefined {
  if (handedBack) return { name: "browser_snapshot", args: {} };
  if (blocks?.length !== 1 || blocks[0]?.kind !== "text") return undefined;
  const message = blocks[0].text.trim();
  if (/^read the current browser page\s*:/i.test(message)) {
    return { name: "browser_snapshot", args: {} };
  }
  const target = /^open in the bot browser\s*:\s*(\S{1,2048})$/i.exec(message)?.[1];
  if (!target || !URL.canParse(target)) return undefined;
  const url = new URL(target);
  if (url.protocol !== "https:" || url.username || url.password) return undefined;
  return { name: "browser_navigate", args: { url: url.href } };
}
