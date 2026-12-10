import type { ThreadMessage } from "@rakazo/contracts";

/*
 * The chat column. `--chat-gutter` (styles.css) is the one width rule: the transcript, the
 * composer and the row above the composer all pad by it, so their edges line up at every width.
 * Phones keep their own fixed side padding.
 */
export const TRANSCRIPT_CONTENT_PADDING = "px-4 md:px-(--chat-gutter)";
export const COMPOSER_PADDING = "px-3 md:px-(--chat-gutter)";

/*
 * 8rem beside a bubble keeps room for its hover actions; touch screens have none. Bot replies
 * may use the rest of the column for wide math, tables and code, while their paragraphs stop at
 * a readable measure (`--chat-measure`). Cards are as wide as a full line of reply text.
 */
const BOT_BUBBLE_WIDTH = "max-w-[min(88%,calc(100%_-_8rem))] [@media(hover:none)]:max-w-[88%]";
const USER_BUBBLE_WIDTH =
  "max-w-[min(84%,calc(100%_-_8rem),42rem)] [@media(hover:none)]:max-w-[min(84%,42rem)]";
export const CARD_FRAME_WIDTH =
  "max-w-[min(calc(100%_-_8rem),46rem)] [@media(hover:none)]:max-w-[46rem]";

export function bubbleFrameWidth(role: ThreadMessage["role"]) {
  return role === "user" ? USER_BUBBLE_WIDTH : BOT_BUBBLE_WIDTH;
}
