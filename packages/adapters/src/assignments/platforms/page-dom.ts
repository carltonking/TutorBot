import type { AssignmentPlatformId, AssignmentStatus } from "@rakazo/contracts";
import { assignmentPlatform, courseCodeIn, hostWithin } from "@rakazo/core";

/** What every platform parser is given: the loaded page plus the clock and the student's zone. */
export type PageParserInput = {
  document: Document;
  url: URL;
  now: Date;
  /** IANA zone (such as "America/New_York") used for dates that show no offset. */
  timeZone: string;
};

/** What every platform parser returns; an empty `readings` list always comes with a warning. */
export type PageParserResult<R> = { readings: R[]; warnings: string[] };

/** An element's visible text with runs of whitespace collapsed to single spaces. */
export function text(element: Element | null | undefined): string {
  return element?.textContent?.replace(/\s+/g, " ").trim() ?? "";
}

/** The first element matching any selector, trying them in order (newest markup first). */
export function first(root: ParentNode, selectors: string[]): Element | null {
  for (const selector of selectors) {
    const element = root.querySelector(selector);
    if (element) return element;
  }
  return null;
}

/** Reads "5 / 10" (or "5/10") into a score and the points it is out of. */
export function parseScore(raw: string): { score?: number; points?: number } {
  const match = raw.match(/(\d+(?:\.\d+)?)\s*\/\s*(\d+(?:\.\d+)?)/);
  if (!match || Number(match[2]) <= 0) return {};
  return { score: Number(match[1]), points: Number(match[2]) };
}

/**
 * A status guessed from a row's text. A score such as "0 / 25" means graded, even at zero.
 *
 * Negative wording is checked FIRST and with whole words. Otherwise "Not submitted" would match
 * /submitted/, "Unsubmitted" would match /submitted/ too, and "0 / 10 not graded" would look like
 * a grade because of the score and the word "graded".
 */
export function parseStatus(raw: string): AssignmentStatus {
  if (
    /\b(?:no submissions?|not submitted|unsubmitted|not started|not attempted|not completed|incomplete|missing)\b/i.test(
      raw,
    )
  ) {
    return "not_started";
  }
  // "Not graded", "Ungraded" and "Graded: pending" are not grades, so a score beside them is
  // not trusted either; the work may still have been submitted.
  if (/\b(?:not graded|ungraded|grade pending|pending grade)\b/i.test(raw)) {
    return /\bsubmitted\b/i.test(raw) ? "submitted" : "unknown";
  }
  if (/\bgraded\b|\d\s*\/\s*\d/i.test(raw)) return "graded";
  if (/\b(?:submitted|completed)\b/i.test(raw)) return "submitted";
  if (/\b(?:in progress|started|attempted)\b/i.test(raw)) return "in_progress";
  return "unknown";
}

/** US zone abbreviations as the fixed offsets `Date` understands. */
const ZONE_OFFSETS: Record<string, string> = {
  EDT: "GMT-0400",
  EST: "GMT-0500",
  CDT: "GMT-0500",
  CST: "GMT-0600",
  MDT: "GMT-0600",
  MST: "GMT-0700",
  PDT: "GMT-0700",
  PST: "GMT-0800",
};

/** Fixed UTC offset in minutes for a "+0530", "-04:00" or "Z" ending. */
function offsetMinutes(raw: string): number {
  if (raw.toUpperCase() === "Z") return 0;
  const sign = raw.startsWith("-") ? -1 : 1;
  const digits = raw.replace(/[^0-9]/g, "");
  return sign * (Number(digits.slice(0, 2)) * 60 + Number(digits.slice(2, 4)));
}

/** UTC milliseconds of a calendar date and time, or undefined if it is impossible (Feb 30, 25:00). */
function checkedUtc(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  second = 0,
): number | undefined {
  if (month < 1 || month > 12 || day < 1 || hour > 23 || minute > 59 || second > 59) {
    return undefined;
  }
  const ms = Date.UTC(year, month - 1, day, hour, minute, second);
  // Date.UTC rolls Feb 30 into March; refuse that instead of silently moving the deadline.
  return new Date(ms).getUTCDate() === day ? ms : undefined;
}

const MONTH_NAMES = [
  "january",
  "february",
  "march",
  "april",
  "may",
  "june",
  "july",
  "august",
  "september",
  "october",
  "november",
  "december",
];

/**
 * A date the page shows together with its zone, as an ISO time. Undefined when the year or the
 * zone is missing, or when the text is not one of the shapes below, so a deadline is never
 * guessed. Only two shapes are accepted (not whatever `new Date()` happens to tolerate, which
 * turns "Due soon 2026 EST" into January 1st and rolls "Feb 30" into March):
 *  - "2026-05-04 23:59:00 -0400" / "2026-05-04T23:59:00Z" (a numeric offset or Z);
 *  - "[Friday,] Oct 15, 2026 [at] 11:59 PM EDT" (a US zone abbreviation).
 */
export function parseDate(raw: string | undefined | null): string | undefined {
  if (!raw || raw.length > 100) return undefined;
  const value = raw.trim();

  const iso = value.match(
    /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?\s?(Z|[+-]\d{2}:?\d{2})$/,
  );
  if (iso) {
    const ms = checkedUtc(
      Number(iso[1]),
      Number(iso[2]),
      Number(iso[3]),
      Number(iso[4]),
      Number(iso[5]),
      Number(iso[6] ?? 0),
    );
    if (ms === undefined) return undefined;
    return new Date(ms - offsetMinutes(iso[7] ?? "Z") * 60_000).toISOString();
  }

  const text = value.match(
    /^(?:[A-Za-z]{3,9},?\s+)?([A-Za-z]{3,9})\.?\s+(\d{1,2}),?\s+(\d{4}),?\s+(?:at\s+)?(\d{1,2}):(\d{2})\s?(AM|PM)?\s+([ECMP][DS]T)$/i,
  );
  if (!text) return undefined;
  const word = (text[1] ?? "").toLowerCase();
  const month = MONTH_NAMES.findIndex((name) => word.length >= 3 && name.startsWith(word));
  if (month < 0) return undefined;
  let hour = Number(text[4]);
  if (text[6]) {
    const converted = hour24(hour, text[6]);
    if (converted === undefined) return undefined;
    hour = converted;
  }
  const offset = ZONE_OFFSETS[(text[7] ?? "").toUpperCase()];
  if (!offset) return undefined;
  const ms = checkedUtc(Number(text[3]), month + 1, Number(text[2]), hour, Number(text[5]));
  if (ms === undefined) return undefined;
  return new Date(ms - offsetMinutes(offset.replace("GMT", "")) * 60_000).toISOString();
}

/**
 * The ISO time of a wall-clock time in an IANA zone. Daylight saving is worked out for that exact
 * date, never with a fixed offset. Undefined for an impossible date (February 30), a time that
 * does not exist (the skipped hour in spring), or an unknown zone.
 */
export function zonedWallTime(
  wall: { year: number; month: number; day: number; hour: number; minute: number },
  timeZone: string,
): string | undefined {
  const { year, month, day, hour, minute } = wall;
  if (month < 1 || month > 12 || day < 1 || hour > 23 || minute > 59) return undefined;
  const wallMs = Date.UTC(year, month - 1, day, hour, minute);
  // Date.UTC rolls February 30 into March; reject that instead of moving the deadline.
  if (new Date(wallMs).getUTCMonth() !== month - 1) return undefined;
  try {
    const format = new Intl.DateTimeFormat("en-US", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hourCycle: "h23",
    });
    // The wall-clock time the zone shows at a given instant.
    const shownAt = (instant: number) => {
      const parts = Object.fromEntries(
        format.formatToParts(new Date(instant)).map((part) => [part.type, part.value]),
      );
      return Date.UTC(
        Number(parts.year),
        Number(parts.month) - 1,
        Number(parts.day),
        Number(parts.hour),
        Number(parts.minute),
        Number(parts.second),
      );
    };
    // Start from the wall time as if it were UTC and correct by what the zone actually shows.
    let instant = wallMs;
    for (let i = 0; i < 3; i++) instant += wallMs - shownAt(instant);
    return shownAt(instant) === wallMs ? new Date(instant).toISOString() : undefined;
  } catch {
    return undefined;
  }
}

/** Converts a 12-hour clock reading ("11" and "PM") to 24 hours; undefined if not a valid hour. */
export function hour24(hour12: number, meridiem: string): number | undefined {
  if (hour12 < 1 || hour12 > 12) return undefined;
  return (hour12 % 12) + (meridiem.toUpperCase() === "PM" ? 12 : 0);
}

const TERM = /\b(Fall|Spring|Summer|Winter) 20\d\d\b/;

/** The course fields shared by every reading: its name, plus a code and term when the name has them. */
export function courseFields(courseName: string): {
  courseName: string;
  courseCode?: string;
  term?: string;
} {
  const courseCode = courseCodeIn(courseName);
  const term = courseName.match(TERM)?.[0];
  return {
    courseName,
    ...(courseCode ? { courseCode } : {}),
    ...(term ? { term } : {}),
  };
}

/** Query parameters worth keeping on a saved link, per platform. Everything else (sessions) is dropped. */
const KEPT_QUERY_PARAMS: Partial<Record<AssignmentPlatformId, readonly string[]>> = {
  webassign: ["dep", "course", "action", "f"],
  mindtap: ["deploymentId", "nbId", "snapshotId", "eISBN"],
  cengage: ["deploymentId", "nbId", "snapshotId", "eISBN"],
  pearson: ["view"],
  brightspace: ["ou", "db", "qi", "itemIdentifier"],
};

/**
 * A link as it may be saved: HTTPS, no login details, no fragment, only the query parameters
 * listed for the platform, and only on the platform's own host. Undefined for anything else.
 *
 * Brightspace has no shared host (every school has its own), so its caller passes `ownOrigin`,
 * the page's origin, and only links on exactly that origin are kept.
 */
export function safeAssignmentUrl(
  raw: string,
  platform: AssignmentPlatformId,
  ownOrigin?: string,
): string | undefined {
  if (!URL.canParse(raw)) return undefined;
  const url = new URL(raw);
  // A non-standard port (":8443") is never a platform's own page.
  if (url.protocol !== "https:" || url.username || url.password || url.port) return undefined;
  const onPlatformHost = ownOrigin
    ? url.origin === ownOrigin
    : assignmentPlatform(platform).hosts.some((host) => hostWithin(url.hostname, host));
  if (!onPlatformHost) return undefined;
  url.hash = "";
  const kept = KEPT_QUERY_PARAMS[platform] ?? [];
  for (const key of [...url.searchParams.keys()]) {
    if (!kept.includes(key)) url.searchParams.delete(key);
  }
  return url.href;
}
