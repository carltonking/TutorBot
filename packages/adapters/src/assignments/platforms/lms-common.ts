import type { AssignmentType } from "@rakazo/contracts";
import { assignmentTypeFromTitle } from "@rakazo/core";
import { hour24, parseDate, zonedWallTime } from "./page-dom.js";

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const DAY_MS = 86_400_000;

/** The calendar day a moment falls on in an IANA zone. */
export function dayIn(instant: Date, timeZone: string) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    })
      .formatToParts(instant)
      .map((part) => [part.type, part.value]),
  );
  return { year: Number(parts.year), month: Number(parts.month), day: Number(parts.day) };
}

const CLOCK = String.raw`(\d{1,2})(?::(\d{2}))?\s*([AaPp])\.?\s?[Mm]\.?`;
const YEARLESS = new RegExp(
  String.raw`^(?:[A-Za-z]{3,9}\.?,?\s+)?([A-Za-z]{3,9})\.?\s+(\d{1,2})(?:,?\s+(\d{4}))?,?\s+(?:(?:at|by|@)\s+)?${CLOCK}\s*(?:\(?([A-Z]{2,4})\)?)?\s*$`,
);
const RELATIVE = new RegExp(
  String.raw`^(today|tomorrow|yesterday)\s*(?:,|at|by|@)?\s+${CLOCK}\s*$`,
  "i",
);
const RELATIVE_DAYS: Record<string, number> = { today: 0, tomorrow: 1, yesterday: -1 };

/**
 * A learning-platform date as an ISO time. Reads what `parseDate` reads, plus the shapes Canvas
 * and Moodle add: "Dec 8 at 11:59pm" with no year, "Dec 8 by 11:59pm", and "tomorrow at
 * 11:59pm". Times show no offset, so they are read in the student's zone. A date with no year
 * takes the year that puts it within six months of `now`, so a December date seen in January
 * stays December. Undefined for anything it can't read exactly.
 */
export function lmsDate(
  raw: string | undefined | null,
  now: Date,
  timeZone: string,
  locale?: string,
): string | undefined {
  if (!raw || raw.length > 200) return undefined;
  const value = raw
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^(?:due|closes?|available until)(?: on| date| by)?\s*:?\s*/i, "");

  const relative = value.match(RELATIVE);
  if (relative) {
    const offset = RELATIVE_DAYS[(relative[1] ?? "").toLowerCase()] ?? 0;
    const hour = hour24(Number(relative[2]), `${relative[4]}M`);
    if (hour === undefined) return undefined;
    return zonedWallTime(
      {
        ...dayIn(new Date(now.getTime() + offset * DAY_MS), timeZone),
        hour,
        minute: Number(relative[3] ?? 0),
      },
      timeZone,
    );
  }

  const match = value.match(YEARLESS);
  if (match) {
    const month = MONTHS.indexOf((match[1] ?? "").slice(0, 3).toLowerCase()) + 1;
    const hour = hour24(Number(match[4]), `${match[6]}M`);
    if (month < 1 || hour === undefined) return undefined;
    const today = dayIn(now, timeZone);
    let year = match[3] ? Number(match[3]) : today.year;
    if (!match[3]) {
      const gap = (year - today.year) * 12 + (month - today.month);
      if (gap > 6) year -= 1;
      else if (gap < -6) year += 1;
    }
    const day = Number(match[2]);
    const minute = Number(match[5] ?? 0);
    // A zone word ("EST") is read by parseDate, which knows the fixed ones.
    if (match[7]) {
      const clock = `${match[4]}:${String(minute).padStart(2, "0")} ${match[6]}M ${match[7]}`;
      return parseDate(`${match[1]} ${day}, ${year} ${clock}`, timeZone);
    }
    return zonedWallTime({ year, month, day, hour, minute }, timeZone);
  }
  return parseDate(value, timeZone, locale);
}

/**
 * A link as it may be saved: HTTPS on the page's own origin, no login details or fragment, and
 * only the listed query parameters. Undefined for anything else.
 */
export function ownPageLink(
  raw: string | null | undefined,
  page: URL,
  keep: readonly string[] = [],
): string | undefined {
  if (!raw || !URL.canParse(raw, page.href)) return undefined;
  const url = new URL(raw, page.href);
  if (url.protocol !== "https:" || url.origin !== page.origin || url.username || url.password) {
    return undefined;
  }
  url.hash = "";
  for (const key of [...url.searchParams.keys()]) {
    if (!keep.includes(key)) url.searchParams.delete(key);
  }
  return url.href;
}

/**
 * The JSON object a Canvas page assigns to `ENV` in an inline script, or undefined when there is
 * none or it is not plain JSON. The script is only read as text, never run.
 */
export function embeddedEnv(document: Document): Record<string, unknown> | undefined {
  for (const script of document.querySelectorAll("script:not([src])")) {
    const source = script.textContent ?? "";
    const start = source.search(/\bENV\s*=\s*\{/);
    if (start < 0) continue;
    const open = source.indexOf("{", start);
    let depth = 0;
    let inString = false;
    for (let i = open; i < source.length; i++) {
      const char = source[i];
      if (inString) {
        if (char === "\\") i++;
        else if (char === '"') inString = false;
      } else if (char === '"') inString = true;
      else if (char === "{") depth++;
      else if (char === "}" && --depth === 0) {
        try {
          const parsed: unknown = JSON.parse(source.slice(open, i + 1));
          if (parsed && typeof parsed === "object") return parsed as Record<string, unknown>;
        } catch {
          // Not plain JSON (it has code in it); the page's markup is read instead.
        }
        break;
      }
    }
  }
  return undefined;
}

const SIGN_IN_WARNING =
  "The platform refused the request. Sign in to the school site, then open the address again.";

/**
 * The JSON a page shows as its text, as a browser displays a same-origin API address (a GET only;
 * nothing here builds or follows a request). Canvas puts "while(1);" in front of its JSON; that
 * is dropped. The error says what is wrong when there is no usable JSON, naming sign-in for the
 * refusals Canvas and Blackboard send.
 */
export function jsonBody(document: Document): { value?: unknown; error?: string } {
  const raw = (document.body?.textContent ?? "").trim().replace(/^while\s*\(1\)\s*;\s*/, "");
  if (!raw) return { error: "The page is empty." };
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return { error: "The page is not JSON. It may be a sign-in page." };
  }
  if (value && typeof value === "object" && !Array.isArray(value)) {
    const body = value as Record<string, unknown>;
    const status = typeof body.status === "string" ? body.status : "";
    if (
      Array.isArray(body.errors) ||
      /unauthor|forbidden|unauthenticated/i.test(status) ||
      typeof body.error === "string" ||
      typeof body.status === "number"
    ) {
      return { value, error: SIGN_IN_WARNING };
    }
  }
  return { value };
}

/** The kind of work a Canvas item is: its link or API kind first, then its icon, then its title. */
export function canvasType(title: string, kind: string | undefined, icon = ""): AssignmentType {
  const byTitle = assignmentTypeFromTitle(title);
  if (kind === "discussion" || icon.includes("icon-discussion")) return "discussion";
  if (kind === "quiz" || icon.includes("icon-quiz")) return byTitle === "exam" ? "exam" : "quiz";
  return byTitle;
}

/**
 * The row an item's link sits in, for pages whose markup is not public: the nearest ancestor,
 * within a few levels, that holds this link and no other item link, stopping at a list item or
 * table row. `others` selects the item links of the page.
 */
export function rowAround(link: Element, root: Element, others: string): Element {
  let node: Element = link;
  for (let depth = 0; depth < 6 && node.parentElement && node !== root; depth++) {
    const parent: Element = node.parentElement;
    if (parent.querySelectorAll(others).length > 1) break;
    node = parent;
    if (/^(?:li|tr|article)$/i.test(node.tagName)) break;
  }
  return node;
}

const DUE_IN_ROW =
  /\b[Dd]ue\b(?: on| by| date)?\s*:?\s*((?:[Tt]oday|[Tt]omorrow|[Yy]esterday|(?:[A-Za-z]{3,9}\.?,?\s+)?[A-Za-z]{3,9}\.?\s+\d{1,2}(?:,?\s+\d{4})?|\d{1,2}\s+[A-Za-z]{3,9}\.?(?:,?\s+\d{4})?)(?:,?\s+(?:(?:at|by|@)\s+)?\d{1,2}(?::\d{2})?\s*[AaPp]\.?[Mm]\.?(?:\s+[A-Z]{2,4})?)?)/;

/** The date words after "Due" in a row's text, or undefined when the row has no due text. */
export function dueInRow(row: string): string | undefined {
  return row.match(DUE_IN_ROW)?.[1];
}

const NO_DUE_DATE = /\bno due date\b/i;

/**
 * What a row's words say of its due date: a date to read ("Due Dec 8"), none at all ("No due
 * date", which is not a date the reader failed to read), or nothing.
 */
export function dueDateShown(row: string): "date" | "none" | undefined {
  if (NO_DUE_DATE.test(row)) return "none";
  return /\bDue\b/i.test(row) ? "date" : undefined;
}

/** An element's text with a space between every piece, so adjacent blocks do not run together. */
export function rowWords(element: Element): string {
  const words: string[] = [];
  const walker = element.ownerDocument.createTreeWalker(element, 4 /* NodeFilter.SHOW_TEXT */);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const piece = node.textContent?.replace(/\s+/g, " ").trim();
    if (piece) words.push(piece);
  }
  return words.join(" ");
}
