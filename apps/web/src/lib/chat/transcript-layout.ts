import type { ThreadMessage } from "@rakazo/contracts";
import { isQuestionAskBlock } from "@rakazo/core";

/*
 * The chat column. `--chat-gutter` (styles.css) is the one width rule: the transcript, the
 * composer and the row above the composer all pad by it, so their edges line up at every width.
 * Phones keep their own fixed side padding.
 */
export const TRANSCRIPT_CONTENT_PADDING = "px-4 md:px-(--chat-gutter)";
export const COMPOSER_PADDING = "px-3 md:px-(--chat-gutter)";

/*
 * 8rem beside a bubble keeps room for its hover actions, but only where there is a pointer to
 * hover with and room to spare (1024px and wider). Touch screens and narrow windows use the
 * whole column. Bot replies may use the rest of the column for wide math, tables and code, while
 * their paragraphs stop at a readable measure (`--chat-measure`). Cards are as wide as a full
 * line of reply text. Tailwind reads these class names as written, so each is a full literal.
 */
const BOT_BUBBLE_WIDTH =
  "max-w-[88%] [@media(hover:hover)_and_(min-width:64rem)]:max-w-[min(88%,calc(100%_-_8rem))]";
const USER_BUBBLE_WIDTH =
  "max-w-[min(84%,42rem)] [@media(hover:hover)_and_(min-width:64rem)]:max-w-[min(84%,calc(100%_-_8rem),42rem)]";
const CARD_FRAME_WIDTH =
  "max-w-[46rem] [@media(hover:hover)_and_(min-width:64rem)]:max-w-[min(calc(100%_-_8rem),46rem)]";
const COMPACT_CARD_FRAME_WIDTH =
  "max-w-xl [@media(hover:hover)_and_(min-width:64rem)]:max-w-[min(calc(100%_-_8rem),36rem)]";

export function bubbleFrameWidth(role: ThreadMessage["role"]) {
  return role === "user" ? USER_BUBBLE_WIDTH : BOT_BUBBLE_WIDTH;
}

/**
 * The frame around a message that asks for something. Approvals and secret requests are compact
 * cards, so on their own they get a frame of their width: hover actions sit at the frame's edge.
 */
export function cardFrameWidth(blocks: ThreadMessage["blocks"]) {
  return blocks.some((block) => block.kind === "text" || isQuestionAskBlock(block))
    ? CARD_FRAME_WIDTH
    : COMPACT_CARD_FRAME_WIDTH;
}
