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

/** A status guessed from a row's text. A score such as "0 / 25" means graded, even at zero. */
export function parseStatus(raw: string): AssignmentStatus {
  if (/no submission|not submitted|not started|not attempted/i.test(raw)) return "not_started";
  if (/graded|\d\s*\/\s*\d/i.test(raw)) return "graded";
  if (/submitted|completed/i.test(raw)) return "submitted";
  if (/in progress|started|attempted/i.test(raw)) return "in_progress";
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

/**
 * A date the page shows together with its zone, as an ISO time. Undefined when the year or the
 * zone is missing, so a deadline is never guessed in the wrong zone.
 */
export function parseDate(raw: string | undefined | null): string | undefined {
  if (!raw) return undefined;
  // Gradescope writes "2026-05-04 23:59:00 -0400"; turn it into a standard ISO time.
  let value = raw
    .trim()
    .replace(/^(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2}:\d{2}) ([+-]\d{2})(\d{2})$/, "$1T$2$3:$4");
  if (!/\b\d{4}\b/.test(value)) return undefined;
  if (!/(Z|[+-]\d{2}:?\d{2}|[ECMP][DS]T)\b/.test(value)) return undefined;
  value = value
    .replace(/\bat\b/, "")
    .replace(/\b[ECMP][DS]T\b/, (zone) => ZONE_OFFSETS[zone] ?? zone);
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? date.toISOString() : undefined;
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
  if (url.protocol !== "https:" || url.username || url.password) return undefined;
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
