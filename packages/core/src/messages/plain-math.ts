/*
 * LaTeX as readable plain text, for the places that cannot typeset it: chat previews,
 * notifications, search results and the phone's quiz cards. `\frac{1}{2}` reads `1/2`,
 * `x^{2}` reads `x²`, `\sum_{n=1}^\infty` reads `Σₙ₌₁^∞`.
 */

/** Greek letters and symbols a LaTeX command stands for. */
const SYMBOLS: Readonly<Record<string, string>> = {
  cdot: "⋅",
  times: "×",
  div: "÷",
  pm: "±",
  mp: "∓",
  ast: "∗",
  circ: "∘",
  le: "≤",
  leq: "≤",
  ge: "≥",
  geq: "≥",
  ll: "≪",
  gg: "≫",
  ne: "≠",
  neq: "≠",
  approx: "≈",
  sim: "∼",
  simeq: "≃",
  equiv: "≡",
  propto: "∝",
  infty: "∞",
  partial: "∂",
  nabla: "∇",
  sum: "Σ",
  prod: "∏",
  int: "∫",
  iint: "∬",
  oint: "∮",
  to: "→",
  rightarrow: "→",
  leftarrow: "←",
  gets: "←",
  leftrightarrow: "↔",
  Rightarrow: "⇒",
  implies: "⇒",
  Leftarrow: "⇐",
  Leftrightarrow: "⇔",
  iff: "⇔",
  mapsto: "↦",
  in: "∈",
  notin: "∉",
  subset: "⊂",
  subseteq: "⊆",
  supset: "⊃",
  cup: "∪",
  cap: "∩",
  emptyset: "∅",
  varnothing: "∅",
  forall: "∀",
  exists: "∃",
  neg: "¬",
  land: "∧",
  lor: "∨",
  perp: "⊥",
  parallel: "∥",
  angle: "∠",
  therefore: "∴",
  ldots: "…",
  dots: "…",
  cdots: "⋯",
  prime: "′",
  hbar: "ħ",
  ell: "ℓ",
  langle: "⟨",
  rangle: "⟩",
  lfloor: "⌊",
  rfloor: "⌋",
  lceil: "⌈",
  rceil: "⌉",
  mid: "∣",
  vert: "|",
  alpha: "α",
  beta: "β",
  gamma: "γ",
  delta: "δ",
  epsilon: "ε",
  varepsilon: "ε",
  zeta: "ζ",
  eta: "η",
  theta: "θ",
  vartheta: "ϑ",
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

/** Named functions, which read as their name. */
const FUNCTIONS = new Set(
  "sin cos tan sec csc cot sinh cosh tanh arcsin arccos arctan log ln lg exp lim limsup liminf max min sup inf det gcd arg deg dim ker Pr mod bmod".split(
    " ",
  ),
);
/** Commands whose argument is text or a styled letter to keep as it is. */
const TEXT_COMMANDS = new Set(
  "text textrm textbf textit mathrm mathbf mathit mathsf mathtt mathbb mathcal mathfrak boldsymbol operatorname overline underline vec hat bar tilde dot ddot widehat widetilde".split(
    " ",
  ),
);
/** Commands that only size, space or style the formula. */
const DROPPED = new Set(
  "left right big Big bigg Bigg displaystyle textstyle scriptstyle limits nolimits quad qquad".split(
    " ",
  ),
);

const SUPERSCRIPTS = toMap(
  "0123456789+-=()abcdefghijklmnoprstuvwxyz",
  "⁰¹²³⁴⁵⁶⁷⁸⁹⁺⁻⁼⁽⁾ᵃᵇᶜᵈᵉᶠᵍʰⁱʲᵏˡᵐⁿᵒᵖʳˢᵗᵘᵛʷˣʸᶻ",
);
const SUBSCRIPTS = toMap("0123456789+-=()aehijklmnoprstuvx", "₀₁₂₃₄₅₆₇₈₉₊₋₌₍₎ₐₑₕᵢⱼₖₗₘₙₒₚᵣₛₜᵤᵥₓ");

function toMap(from: string, to: string): ReadonlyMap<string, string> {
  const targets = [...to];
  return new Map([...from].map((char, index) => [char, targets[index]!]));
}

/** Deeper nesting than any real formula; past it the rest reads as it is. */
const MAX_DEPTH = 12;
const COMMAND_NAME = /[A-Za-z]+/y;

type Cursor = { s: string; i: number };

function isLetter(char: string | undefined): boolean {
  return char !== undefined && /[A-Za-z]/.test(char);
}

/** Parenthesises anything that is not one word or number, so a/b stays unambiguous. */
function grouped(text: string): string {
  return /^[\p{L}\p{N}.′]+$/u.test(text) ? text : `(${text})`;
}

function script(body: string, map: ReadonlyMap<string, string>, marker: string): string {
  const raised = [...body].map((char) => map.get(char));
  if (raised.every((char) => char !== undefined)) return raised.join("");
  return body.length === 1 ? `${marker}${body}` : `${marker}(${body})`;
}

/** One argument: a braced group, or the single command or character that follows. */
function argument(cursor: Cursor, depth: number): string {
  while (cursor.s[cursor.i] === " ") cursor.i++;
  if (cursor.i >= cursor.s.length) return "";
  return atom(cursor, depth);
}

function command(cursor: Cursor, depth: number): string {
  const next = cursor.s[cursor.i];
  if (next === undefined) return "";
  if (!isLetter(next)) {
    cursor.i++;
    if (next === "{" || next === "}" || next === "%" || next === "&" || next === "$") return next;
    if (next === "," || next === ";" || next === ":" || next === " " || next === "\\") return " ";
    return next === "!" ? "" : next;
  }
  COMMAND_NAME.lastIndex = cursor.i;
  const name = COMMAND_NAME.exec(cursor.s)![0];
  cursor.i += name.length;
  if (name === "frac" || name === "dfrac" || name === "tfrac" || name === "cfrac") {
    const top = argument(cursor, depth);
    const bottom = argument(cursor, depth);
    return `${grouped(top)}/${grouped(bottom)}`;
  }
  if (name === "sqrt") {
    let index = "";
    if (cursor.s[cursor.i] === "[") {
      const close = cursor.s.indexOf("]", cursor.i);
      if (close !== -1) {
        index = plainLatex(cursor.s.slice(cursor.i + 1, close));
        cursor.i = close + 1;
      }
    }
    const root =
      index === "3"
        ? "∛"
        : index === "4"
          ? "∜"
          : `${index ? script(index, SUPERSCRIPTS, "^") : ""}√`;
    return `${root}${grouped(argument(cursor, depth))}`;
  }
  if (name === "begin" || name === "end") {
    argument(cursor, depth);
    return " ";
  }
  if (TEXT_COMMANDS.has(name)) return argument(cursor, depth);
  if (FUNCTIONS.has(name))
    return isLetter(cursor.s[cursor.i]) || cursor.s[cursor.i] === "\\" ? `${name} ` : name;
  if (DROPPED.has(name)) return name.startsWith("q") ? " " : "";
  return SYMBOLS[name] ?? "";
}

function atom(cursor: Cursor, depth: number): string {
  const char = cursor.s[cursor.i++]!;
  if (char === "{") return sequence(cursor, depth + 1, true);
  if (char === "}" || char === "&") return "";
  if (char === "~") return " ";
  if (char === "'") return "′";
  if (char === "^" || char === "_") {
    const body = argument(cursor, depth);
    if (!body) return "";
    if (char === "^" && body === "∘") return "°";
    return char === "^" ? script(body, SUPERSCRIPTS, "^") : script(body, SUBSCRIPTS, "_");
  }
  return char === "\\" ? command(cursor, depth) : char;
}

function sequence(cursor: Cursor, depth: number, braced: boolean): string {
  // Past the depth limit the rest is kept as written, braces dropped.
  if (depth > MAX_DEPTH) {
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
    out += atom(cursor, depth);
  }
  return out;
}

/** One formula, without its delimiters, as readable plain text. */
export function plainLatex(formula: string): string {
  return sequence({ s: formula, i: 0 }, 0, false).replace(/\s+/g, " ").trim();
}

/**
 * Text whose `$...$`, `$$...$$`, `\(...\)` and `\[...\]` formulas read as plain symbols instead
 * of raw LaTeX. A lone or escaped dollar sign, as in a price, stays as written. `wrap` receives
 * each converted formula, so a caller can hold it apart from later passes over the text.
 */
export function plainMathText(text: string, wrap: (formula: string) => string = (f) => f): string {
  if (!/[$\\]/.test(text)) return text;
  let out = "";
  let i = 0;
  // Once a closer is missing from the rest of the text it stays missing, so it is not looked for
  // again: a run of unclosed openers is read once.
  const unclosed = new Set<string>();
  while (i < text.length) {
    const char = text[i]!;
    if (char === "\\") {
      const opener = text[i + 1];
      const closer = opener === "(" ? "\\)" : opener === "[" ? "\\]" : undefined;
      const end = closer && !unclosed.has(closer) ? text.indexOf(closer, i + 2) : -1;
      if (closer && end === -1) unclosed.add(closer);
      if (end > i + 2) {
        out += wrap(plainLatex(text.slice(i + 2, end)));
        i = end + 2;
        continue;
      }
      out += text.slice(i, i + 2);
      i += 2;
      continue;
    }
    if (char !== "$") {
      out += char;
      i++;
      continue;
    }
    const delimiter = text.startsWith("$$", i) ? "$$" : "$";
    const start = i + delimiter.length;
    const end = unclosed.has(delimiter) ? -1 : text.indexOf(delimiter, start);
    if (end === -1) unclosed.add(delimiter);
    const body = end === -1 ? "" : text.slice(start, end);
    // An inline formula does not begin or end with a space, and `$5 and $6` is two prices. A
    // display formula usually sits on lines of its own.
    const isFormula =
      end !== -1 &&
      /\S/.test(body) &&
      (delimiter === "$$" || (!/^\s|\s$/.test(body) && !/\d/.test(text[end + 1] ?? "")));
    if (!isFormula) {
      out += delimiter;
      i = start;
      continue;
    }
    out += wrap(plainLatex(body));
    i = end + delimiter.length;
  }
  return out;
}
