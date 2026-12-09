import type { MessageBlock } from "@rakazo/contracts";
import { AGENT_IMPORT_ASK_ACTION_ID, QUIZ_EXPLAIN_FIRST_ACTION_ID } from "@rakazo/contracts";
import { isRetiredImportSetup, isToolActivityBlock } from "@rakazo/core";
import { MAX_QUOTABLE_SOURCE_LENGTH, visibleTextFromMarkdown } from "@rakazo/core/message-quote";

export function isCenteredAgentEvent(blocks: readonly MessageBlock[]): boolean {
  return blocks.some(
    (block) =>
      block.kind === "handoff" ||
      block.kind === "bot_message_sent" ||
      block.kind === "bot_message_received" ||
      block.kind === "channel_message" ||
      block.kind === "routine_event",
  );
}

/** Cards with a text field, buttons or links own the taps that land inside them. */
export function messageHasInlineControls(blocks: readonly MessageBlock[]): boolean {
  return blocks.some(
    (block) =>
      block.kind === "ask" ||
      block.kind === "app_connect" ||
      block.kind === "mcp_approval" ||
      block.kind === "tool_question" ||
      block.kind === "import_setup",
  );
}

export type MessagePresentationSegment = {
  kind: "content";
  blocks: MessageBlock[];
};

/** Blocks the thread draws as their own native card instead of inside the text bubble. */
function isCardBlock(block: MessageBlock): boolean {
  return (
    block.kind === "app_connect" ||
    block.kind === "choice" ||
    block.kind === "computer" ||
    block.kind === "import_setup"
  );
}

export function messagePresentationSegments(
  blocks: readonly MessageBlock[],
): MessagePresentationSegment[] {
  const content = blocks.filter((block) => !isCardBlock(block) && !isToolActivityBlock(block));
  return content.length > 0 ? [{ kind: "content", blocks: content }] : [];
}

/** Keep standalone cards between the contiguous bubble content around them. */
export function splitMessageBlocks(
  blocks: MessageBlock[],
  isStandalone: (block: MessageBlock) => boolean,
): MessageBlock[][] {
  if (!blocks.some(isStandalone)) return [blocks];
  const pieces: MessageBlock[][] = [];
  for (const block of blocks) {
    const previous = pieces.at(-1);
    if (isStandalone(block) || !previous || isStandalone(previous[0]!)) {
      pieces.push([block]);
    } else {
      previous.push(block);
    }
  }
  return pieces;
}

export function hasMessageSenderContent(blocks: readonly MessageBlock[]): boolean {
  if (blocks.some((block) => block.kind === "ask") || isCenteredAgentEvent(blocks)) return false;
  if (blocks.every((block) => block.kind === "app_connect" || block.kind === "mcp_approval")) {
    return false;
  }
  return messagePresentationSegments(blocks).length > 0;
}

export function hasVisibleMessagePresentation(blocks: readonly MessageBlock[]): boolean {
  return blocks.some(
    (block) =>
      !isToolActivityBlock(block) && !isDismissedChoice(block) && !isRetiredImportSetup(block),
  );
}

type AskBlock = Extract<MessageBlock, { kind: "ask" }>;

/**
 * The options a question offers here (the agent import is in the web and desktop apps only), the
 * verdict a tutor's quiz card shows once a pick is judged, and whether the quiz offers asking for
 * an explanation first. That request is a button of its own, never a lettered answer option.
 */
export function askOptions(block: AskBlock): {
  actions: NonNullable<AskBlock["actions"]>;
  explainFirst: boolean;
  verdict?: AskBlock["quizVerdict"];
} {
  const all = block.actions ?? [];
  const actions = all.filter(
    (action) =>
      action.id !== AGENT_IMPORT_ASK_ACTION_ID && action.id !== QUIZ_EXPLAIN_FIRST_ACTION_ID,
  );
  const explainFirst = all.some((action) => action.id === QUIZ_EXPLAIN_FIRST_ACTION_ID);
  return block.quizVerdict
    ? { actions, explainFirst, verdict: block.quizVerdict }
    : { actions, explainFirst };
}

/** Greek letters and symbols a LaTeX command stands for. */
const LATEX_SYMBOLS: Readonly<Record<string, string>> = {
  cdot: "⋅",
  times: "×",
  div: "÷",
  le: "≤",
  leq: "≤",
  ge: "≥",
  geq: "≥",
  ne: "≠",
  neq: "≠",
  approx: "≈",
  pm: "±",
  infty: "∞",
  to: "→",
  rightarrow: "→",
  leftarrow: "←",
  alpha: "α",
  beta: "β",
  gamma: "γ",
  delta: "δ",
  epsilon: "ε",
  varepsilon: "ε",
  zeta: "ζ",
  eta: "η",
  theta: "θ",
  iota: "ι",
  kappa: "κ",
  lambda: "λ",
  mu: "μ",
  nu: "ν",
  xi: "ξ",
  pi: "π",
  rho: "ρ",
  sigma: "σ",
  tau: "τ",
  upsilon: "υ",
  phi: "φ",
  varphi: "φ",
  chi: "χ",
  psi: "ψ",
  omega: "ω",
  Gamma: "Γ",
  Delta: "Δ",
  Theta: "Θ",
  Lambda: "Λ",
  Xi: "Ξ",
  Pi: "Π",
  Sigma: "Σ",
  Phi: "Φ",
  Psi: "Ψ",
  Omega: "Ω",
};

/** Commands whose braces hold plain text to keep as it is. */
const LATEX_TEXT_COMMANDS = new Set(["text", "mathrm", "mathbf", "mathit", "operatorname"]);
/** Commands that only size or space the formula. */
const LATEX_SPACING_COMMANDS = new Set(["left", "right", "quad", "qquad"]);

const SUPERSCRIPTS: Readonly<Record<string, string>> = {
  "0": "⁰",
  "1": "¹",
  "2": "²",
  "3": "³",
  "4": "⁴",
  "5": "⁵",
  "6": "⁶",
  "7": "⁷",
  "8": "⁸",
  "9": "⁹",
  "+": "⁺",
  "-": "⁻",
  "=": "⁼",
  "(": "⁽",
  ")": "⁾",
  n: "ⁿ",
  i: "ⁱ",
};

/** Deeper nesting than any real formula; past it the rest reads as it is. */
const LATEX_MAX_DEPTH = 12;

type LatexCursor = { s: string; i: number };

function isLetter(char: string | undefined): boolean {
  return char !== undefined && ((char >= "a" && char <= "z") || (char >= "A" && char <= "Z"));
}

/** Parenthesises anything that is not one word or number, so a/b stays unambiguous. */
function grouped(text: string): string {
  return /^[\p{L}\p{N}.]+$/u.test(text) ? text : `(${text})`;
}

/** One argument: a braced group, or the single command or character that follows. */
function latexArgument(cursor: LatexCursor, depth: number): string {
  while (cursor.s[cursor.i] === " ") cursor.i++;
  if (cursor.i >= cursor.s.length) return "";
  return latexAtom(cursor, depth);
}

function latexAtom(cursor: LatexCursor, depth: number): string {
  const char = cursor.s[cursor.i++]!;
  if (char === "{") return latexSequence(cursor, depth + 1, true);
  if (char === "}") return "";
  if (char === "^" || char === "_") {
    const body = latexArgument(cursor, depth);
    if (!body) return "";
    if (char === "_") return body.length === 1 ? `_${body}` : `_(${body})`;
    const raised = [...body].map((c) => SUPERSCRIPTS[c]);
    if (raised.every((c) => c !== undefined)) return raised.join("");
    return body.length === 1 ? `^${body}` : `^(${body})`;
  }
  if (char !== "\\") return char;
  const next = cursor.s[cursor.i];
  if (next === undefined) return "";
  if (!isLetter(next)) {
    cursor.i++;
    if (next === "{" || next === "}") return next;
    if (next === "," || next === ";" || next === ":" || next === " " || next === "\\") return " ";
    return next === "!" ? "" : next;
  }
  let end = cursor.i;
  while (isLetter(cursor.s[end])) end++;
  const name = cursor.s.slice(cursor.i, end);
  cursor.i = end;
  if (name === "frac" || name === "dfrac" || name === "tfrac") {
    const top = latexArgument(cursor, depth);
    const bottom = latexArgument(cursor, depth);
    return `${grouped(top)}/${grouped(bottom)}`;
  }
  if (name === "sqrt") return `√(${latexArgument(cursor, depth)})`;
  if (LATEX_TEXT_COMMANDS.has(name)) return latexArgument(cursor, depth);
  if (LATEX_SPACING_COMMANDS.has(name)) return name.startsWith("q") ? " " : "";
  return LATEX_SYMBOLS[name] ?? name;
}

function latexSequence(cursor: LatexCursor, depth: number, braced: boolean): string {
  // Past the depth limit the rest is kept as written, braces dropped.
  if (depth > LATEX_MAX_DEPTH) {
    const rest = cursor.s.slice(cursor.i).replace(/[{}]/g, "");
    cursor.i = cursor.s.length;
    return rest;
  }
  let out = "";
  while (cursor.i < cursor.s.length) {
    if (braced && cursor.s[cursor.i] === "}") {
      cursor.i++;
      return out;
    }
    out += latexAtom(cursor, depth);
  }
  return out;
}

/** One formula as readable plain text: `\frac{1}{2}` reads `1/2`, `x^{2}` reads `x²`. */
function plainLatex(formula: string): string {
  return latexSequence({ s: formula, i: 0 }, 0, false).replace(/\s+/g, " ").trim();
}

/**
 * Text whose `$...$` and `$$...$$` formulas read as plain symbols instead of raw LaTeX, for the
 * places the phone cannot typeset math. A lone dollar sign, as in a price, stays as written.
 */
export function plainMathText(text: string): string {
  if (!text.includes("$")) return text;
  let out = "";
  let i = 0;
  while (i < text.length) {
    if (text[i] !== "$") {
      const next = text.indexOf("$", i);
      const stop = next === -1 ? text.length : next;
      out += text.slice(i, stop);
      i = stop;
      continue;
    }
    const delimiter = text.startsWith("$$", i) ? "$$" : "$";
    const start = i + delimiter.length;
    const end = text.indexOf(delimiter, start);
    const body = end === -1 ? "" : text.slice(start, end);
    // A formula does not begin or end with a space, and `$5 and $6` is two prices.
    const isFormula =
      end !== -1 &&
      body.length > 0 &&
      !/^\s|\s$/.test(body) &&
      !(delimiter === "$" && /\d/.test(text[end + 1] ?? ""));
    if (!isFormula) {
      out += delimiter;
      i = start;
      continue;
    }
    out += plainLatex(body);
    i = end + delimiter.length;
  }
  return out;
}

type ChoiceBlock = Extract<MessageBlock, { kind: "choice" }>;

/** The answer id the server stores when the focus card is dismissed without a choice. */
export const DISMISSED_CHOICE_ANSWER_ID = "_dismissed";

function isDismissedChoice(block: MessageBlock): boolean {
  return block.kind === "choice" && block.answerId === DISMISSED_CHOICE_ANSWER_ID;
}

/**
 * Mark choices the reader just dismissed, before the thread snapshot stores that answer.
 * A message that was only that card then drops out of the thread instead of leaving an empty row.
 */
export function applyLocalChoiceDismissals(
  blocks: readonly MessageBlock[],
  dismissedQuestions: ReadonlySet<string>,
): readonly MessageBlock[] {
  if (dismissedQuestions.size === 0) return blocks;
  let changed = false;
  const next = blocks.map((block) => {
    if (block.kind === "choice" && !block.answerId && dismissedQuestions.has(block.question)) {
      changed = true;
      return { ...block, answerId: DISMISSED_CHOICE_ANSWER_ID };
    }
    return block;
  });
  return changed ? next : blocks;
}

/** Options a choice card lists: all of them until answered, then only the picked one. */
export function choiceCardOptions(block: ChoiceBlock): ChoiceBlock["options"] {
  return block.answerId
    ? block.options.filter((option) => option.id === block.answerId)
    : block.options;
}

/** Pads the content, not the scroll view, so the scroll indicator stays on the screen edge. */
export const THREAD_COLUMN_GUTTER = 20;
const MESSAGE_COLUMN_RATIO = 0.9;
const CARD_MAX_WIDTH = 340;

/** Width of a card in a normal bot row: thread padding, then the 90% column cap. */
export function threadCardWidth(windowWidth: number): number {
  const contentWidth = Math.max(0, windowWidth - THREAD_COLUMN_GUTTER * 2);
  return Math.min(CARD_MAX_WIDTH, Math.floor(contentWidth * MESSAGE_COLUMN_RATIO));
}

// Row chrome calls this per render; the same blocks array then hits the cache.
const quotableSegmentsCache = new WeakMap<readonly MessageBlock[], Map<string, string[]>>();

/**
 * Text segments the reply-quote sheet offers for selection. Quotes derive
 * against the server's visible text, not the bubbles' typographer-rendered
 * glyphs — selecting straight `--` where the bubble drew `—` still validates.
 * A message past the server's source bound yields no segments: it cannot be
 * quoted, so the action must not be offered.
 */
export function quotableMessageSegments(
  role: "user" | "bot" | "system",
  blocks: readonly MessageBlock[],
): string[] {
  const cached = quotableSegmentsCache.get(blocks)?.get(role);
  if (cached) return cached;
  const segments: string[] = [];
  let sourceLength = 0;
  for (const block of blocks) {
    if (block.kind !== "text" || !block.text) continue;
    sourceLength += block.text.length;
    if (sourceLength > MAX_QUOTABLE_SOURCE_LENGTH) {
      segments.length = 0;
      break;
    }
    const text = role === "user" ? block.text : visibleTextFromMarkdown(block.text);
    if (text.trim()) segments.push(text);
  }
  let byRole = quotableSegmentsCache.get(blocks);
  if (!byRole) {
    byRole = new Map();
    quotableSegmentsCache.set(blocks, byRole);
  }
  byRole.set(role, segments);
  return segments;
}

// Markup that can hide a line's words: raw HTML, an image's alt text, a link definition, or a
// link target on a line of its own.
const HIDING_MARKUP = /<|!\[|\]:|\]\(\s*\n/;
// A line whose words survive Markdown: past block markers it opens with a letter, or a number
// that is not an ordered-list marker.
const VISIBLE_LINE = /^[\t >#*+\-_]*(?:\p{L}|\p{N}+(?![\p{N}.)]))/mu;

/**
 * Whether the quote sheet would offer any text, as `quotableMessageSegments` decides it. Every row
 * asks when it is drawn, so a message whose words plainly show skips the Markdown parse.
 */
export function hasQuotableText(
  role: "user" | "bot" | "system",
  blocks: readonly MessageBlock[],
): boolean {
  const cached = quotableSegmentsCache.get(blocks)?.get(role);
  if (cached) return cached.length > 0;
  let sourceLength = 0;
  let visible = false;
  for (const block of blocks) {
    if (block.kind !== "text" || !block.text) continue;
    sourceLength += block.text.length;
    if (sourceLength > MAX_QUOTABLE_SOURCE_LENGTH) return false;
    visible ||=
      role === "user"
        ? block.text.trim() !== ""
        : !HIDING_MARKUP.test(block.text) && VISIBLE_LINE.test(block.text);
  }
  return visible || quotableMessageSegments(role, blocks).length > 0;
}
