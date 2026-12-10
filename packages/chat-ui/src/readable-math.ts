import type { HastNode } from "./table-utils";

/*
 * Inline math is set in text style, where a fraction's parts and their subscripts shrink to
 * about half the text size. Bots write equations inline anyway, so before KaTeX runs:
 * - `$$...$$` written inside a line, and a tall formula (a fraction, sum, integral, limit or
 *   environment) alone on its own line, are laid out as display math;
 * - a fraction left inside a sentence is set at display size, so its parts stay as large as the
 *   text. Fractions inside scripts or inside another fraction keep their normal size.
 */

const TALL =
  /\\(?:[dtc]?frac|[dt]?binom|sum|prod|coprod|int|iint|iiint|oint|lim|bigcup|bigcap|begin|over|choose)(?![A-Za-z])/;
const ENLARGED: Readonly<Record<string, string>> = { frac: "dfrac", binom: "dbinom" };
const LINE_END_PUNCTUATION = /^[.,;:!?]?\s*$/;

/** Deeper nesting than any real formula; past it the rest is kept as written. */
const MAX_DEPTH = 32;
const FRACTIONS = new Set(["frac", "dfrac", "tfrac", "cfrac", "binom", "dbinom", "tbinom"]);

const COMMAND_NAME = /[A-Za-z]+/y;

type Cursor = { s: string; i: number };

/** Up to the closing brace of a group (included), or the end of the formula. */
function texSequence(cursor: Cursor, small: boolean, depth: number, braced: boolean): string {
  if (depth > MAX_DEPTH) {
    const rest = cursor.s.slice(cursor.i);
    cursor.i = cursor.s.length;
    return rest;
  }
  let out = "";
  while (cursor.i < cursor.s.length) {
    if (braced && cursor.s[cursor.i] === "}") {
      cursor.i++;
      return `${out}}`;
    }
    out += texAtom(cursor, small, depth);
  }
  return out;
}

/** One argument: a braced group, or the single command or character that follows. */
function texArgument(cursor: Cursor, small: boolean, depth: number): string {
  let out = "";
  while (/\s/.test(cursor.s[cursor.i] ?? "")) out += cursor.s[cursor.i++];
  return cursor.i < cursor.s.length ? out + texAtom(cursor, small, depth) : out;
}

function texAtom(cursor: Cursor, small: boolean, depth: number): string {
  const char = cursor.s[cursor.i++]!;
  if (char === "{") return `{${texSequence(cursor, small, depth + 1, true)}`;
  if (char === "^" || char === "_") return char + texArgument(cursor, true, depth + 1);
  if (char !== "\\") return char;
  COMMAND_NAME.lastIndex = cursor.i;
  const name = COMMAND_NAME.exec(cursor.s)?.[0];
  if (!name) {
    const escaped = cursor.s[cursor.i] ?? "";
    cursor.i += escaped.length;
    return `\\${escaped}`;
  }
  cursor.i += name.length;
  if (!FRACTIONS.has(name)) return `\\${name}`;
  const command = small ? name : (ENLARGED[name] ?? name);
  return `\\${command}${texArgument(cursor, true, depth + 1)}${texArgument(cursor, true, depth + 1)}`;
}

/** TeX with each `\frac` and `\binom` outside a script or another fraction set at display size. */
export function readableInlineTex(tex: string): string {
  return texSequence({ s: tex, i: 0 }, false, 0, false);
}

function classNames(node: HastNode): unknown[] {
  const value = node.properties?.className;
  return Array.isArray(value) ? value : [];
}

function isInlineMath(node: HastNode): boolean {
  return node.tagName === "code" && classNames(node).includes("math-inline");
}

function texOf(node: HastNode): string {
  return (node.children ?? []).map((child) => child.value ?? "").join("");
}

function setTex(node: HastNode, tex: string) {
  node.children = [{ type: "text", value: tex }];
}

function isLineBreak(node: HastNode | undefined): boolean {
  return node === undefined || (node.type === "element" && node.tagName === "br");
}

function isBlank(node: HastNode): boolean {
  return node.type === "text" && !/\S/.test(node.value ?? "");
}

/**
 * Whether siblings[index] has nothing else on its line, apart from a trailing punctuation mark
 * that can move into the formula. `rest` counts the siblings after it up to and including the
 * line break, which a display formula makes redundant.
 */
function aloneOnLine(
  siblings: HastNode[],
  index: number,
): { punctuation: string; rest: number } | undefined {
  let before = index - 1;
  while (before >= 0 && isBlank(siblings[before]!)) before--;
  if (!isLineBreak(siblings[before])) return undefined;
  const next = siblings[index + 1];
  let after = index + 1;
  let punctuation = "";
  if (next?.type === "text" && LINE_END_PUNCTUATION.test(next.value ?? "")) {
    punctuation = (next.value ?? "").trim();
    after++;
  }
  while (after < siblings.length && isBlank(siblings[after]!)) after++;
  if (!isLineBreak(siblings[after])) return undefined;
  return { punctuation, rest: Math.min(after + 1, siblings.length) - index - 1 };
}

function showAsDisplay(node: HastNode) {
  node.properties = { ...node.properties, className: ["language-math", "math-display"] };
}

/** Rehype plugin, run before rehype-katex. `inline` keeps every formula in the line it is in. */
export function rehypeReadableMath({ inline = false }: { inline?: boolean } = {}) {
  return (tree: HastNode, file: { value?: unknown }) => {
    const source = typeof file.value === "string" ? file.value : "";
    const walk = (parent: HastNode) => {
      const children = parent.children ?? [];
      for (let index = 0; index < children.length; index++) {
        const node = children[index]!;
        if (!isInlineMath(node)) {
          walk(node);
          continue;
        }
        const tex = texOf(node);
        if (!inline && (parent.tagName === "p" || parent.tagName === "li")) {
          const start = node.position?.start?.offset;
          const doubled = start !== undefined && source.startsWith("$$", start);
          const alone = TALL.test(tex) ? aloneOnLine(children, index) : undefined;
          if (doubled || alone) {
            if (alone) {
              setTex(node, `${tex}${alone.punctuation}`);
              children.splice(index + 1, alone.rest);
            }
            showAsDisplay(node);
            continue;
          }
        }
        setTex(node, readableInlineTex(tex));
      }
    };
    walk(tree);
  };
}
