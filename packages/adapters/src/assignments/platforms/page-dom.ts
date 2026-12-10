import type { AssignmentPlatformId, AssignmentStatus } from "@rakazo/contracts";
import { assignmentPlatform, courseCodeIn, hostWithin, withoutLinkSecrets } from "@rakazo/core";

/** What every platform parser is given: the loaded page plus the clock and the student's zone. */
export type PageParserInput = {
  document: Document;
  url: URL;
  now: Date;
  /** IANA zone (such as "America/New_York") used for dates that show no offset. */
  timeZone: string;
};

/**
 * What every platform parser returns; an empty `readings` list always comes with a warning.
 * `listFound` says the page was an assignment list, even an empty one, so
 * reading it counts toward the sync covering the site; a sign-in or home page is not.
 */
export type PageParserResult<R> = {
  readings: R[];
  warnings: string[];
  listFound?: boolean;
  /**
   * The page is a course's whole list, on one page with nothing after it: work it leaves out is
   * no longer on that list. Never set for a calendar, timeline or to-do view, which leave out
   * work by date.
   */
  listComplete?: boolean;
};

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

/** Reads "5 / 10" (or "5/10", "5 out of 10") into a score and the points it is out of. */
export function parseScore(raw: string): { score?: number; points?: number } {
  const match = raw.match(/(\d+(?:\.\d+)?)\s*(?:\/|\bout of\b)\s*(\d+(?:\.\d+)?)/i);
  if (!match || Number(match[2]) <= 0) return {};
  return { score: Number(match[1]), points: Number(match[2]) };
}

/** Work handed in, in any of the words platforms use; never "not submitted" or "unsubmitted". */
const TURNED_IN = /(?<!\bnot )\b(?:submitted|turned in|handed in)\b/i;

/** "Late" as a status, never the late due date, late submissions or a late penalty a row lists. */
const LATE = /\blate\b(?!\s*(?:due|submissions?|penalty|policy|work|days?|until))/i;
/** A grade, a score or completed work: late work that is already done. */
const DONE_WORDS = /\bgraded\b|\bcompleted?\b|\d\s*(?:\/|\bout of\b)\s*\d/i;

/**
 * A status guessed from a row's text. A score such as "0 / 25" means graded, even at zero.
 *
 * Negative wording is checked FIRST and with whole words. Otherwise "Not submitted" would match
 * /submitted/, "Unsubmitted" would match /submitted/ too, and "0 / 10 not graded" would look like
 * a grade because of the score and the word "graded".
 */
export function parseStatus(raw: string): AssignmentStatus {
  if (/\b(?:missing|overdue|past due)\b/i.test(raw) && !TURNED_IN.test(raw)) return "missing";
  // Late and not handed in: still taken, unlike missing. A late due date or policy is not a status.
  if (LATE.test(raw) && !TURNED_IN.test(raw) && !DONE_WORDS.test(raw)) return "late";
  if (
    /\b(?:no submissions?|not submitted|unsubmitted|not turned in|not started|not attempted|not completed?|incomplete)\b/i.test(
      raw,
    )
  ) {
    return "not_started";
  }
  // Excused work is done, with no grade: nothing is left to hand in.
  if (/\bexcused\b/i.test(raw)) return "excused";
  // "Not graded", "Not yet graded", "Needs grading" and "Graded: pending" are not grades, so a
  // score beside them is not trusted either; the work may still have been submitted.
  if (
    /\b(?:not (?:yet )?graded|ungraded|grade pending|pending grade|needs grading|awaiting grading)\b/i.test(
      raw,
    )
  ) {
    return TURNED_IN.test(raw) ? "submitted" : "unknown";
  }
  if (/\bgraded\b|\d\s*\/\s*\d|\d\s+out of\s+\d/i.test(raw)) return "graded";
  if (TURNED_IN.test(raw) || /\bcompleted?\b/i.test(raw)) return "submitted";
  if (/\b(?:in progress|started|attempted)\b/i.test(raw)) return "in_progress";
  return "unknown";
}

/** Zone abbreviations that name one fixed offset. */
const ZONE_OFFSETS: Record<string, string> = {
  EDT: "-0400",
  EST: "-0500",
  CDT: "-0500",
  CST: "-0600",
  MDT: "-0600",
  MST: "-0700",
  PDT: "-0700",
  PST: "-0800",
  AKDT: "-0800",
  AKST: "-0900",
  HDT: "-0900",
  HST: "-1000",
  GMT: "+0000",
  UTC: "+0000",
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

/** Zone abbreviations that name a region rather than an offset; daylight saving is per date. */
const REGION_ZONES: Record<string, string> = {
  ET: "America/New_York",
  CT: "America/Chicago",
  MT: "America/Denver",
  PT: "America/Los_Angeles",
};

const ISO_TIME =
  /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?\s?(Z|[+-]\d{2}:?\d{2})(?![\w:])/;

const WALL_CLOCK =
  /^(?:[A-Za-z]{3,9}\.?,?\s+)?(?:([A-Za-z]{3,9})\.?\s+(\d{1,2}),?\s+(\d{4})|(\d{1,2})\s+([A-Za-z]{3,9})\.?,?\s+(\d{4})|(\d{4})-(\d{2})-(\d{2})),?\s+(?:at\s+)?(\d{1,2}):(\d{2})(?::\d{2})?\s*(?:([AaPp])\.?\s?[Mm]\.?)?(?:\s+\(?([A-Z]{2,4})\)?(?![A-Za-z]))?(?![A-Za-z0-9:])/;

function monthNumber(word: string): number | undefined {
  const lower = word.toLowerCase();
  const index = MONTH_NAMES.findIndex((name) => lower.length >= 3 && name.startsWith(lower));
  return index < 0 ? undefined : index + 1;
}

/**
 * A date as a page writes it, as an ISO time. Undefined when it can't be read exactly, so a
 * deadline is never guessed (`new Date()` would turn "Due soon 2026 EST" into January 1st and
 * roll "Feb 30" into March). A leading "Due:" or "Due on" and any text after the time are ignored.
 * The shapes read:
 *  - "2026-05-04 23:59:00 -0400" / "2026-05-04T23:59:00Z" (a numeric offset or Z);
 *  - "[Tue,] Dec 8, 2026 [at] 11:59 PM", "8 December 2026 23:59" or "2026-12-08 11:59 PM", then
 *    an optional zone: a fixed one such as "EDT", or a region such as "ET" (daylight saving
 *    worked out per date).
 * Numeric day/month dates ("08/12/2026") are never read: their order differs by country. A time
 * with no zone is read in `timeZone`, and is undefined when no zone is given.
 */
export function parseDate(raw: string | undefined | null, timeZone?: string): string | undefined {
  if (!raw || raw.length > 200) return undefined;
  const value = raw
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^due(?: on| date| by)?\s*:?\s*/i, "");

  const iso = value.match(ISO_TIME);
  if (iso) {
    const [, year, month, day, hour, minute, second, offset] = iso;
    const ms = checkedUtc(
      Number(year),
      Number(month),
      Number(day),
      Number(hour),
      Number(minute),
      Number(second ?? 0),
    );
    if (ms === undefined) return undefined;
    return new Date(ms - offsetMinutes(offset ?? "Z") * 60_000).toISOString();
  }

  const match = value.match(WALL_CLOCK);
  if (!match) return undefined;
  const [, monthA, dayA, yearA, dayB, monthB, yearB, yearC, monthC, dayC] = match;
  const year = Number(yearA ?? yearB ?? yearC);
  const month = monthC ? Number(monthC) : monthNumber(monthA ?? monthB ?? "");
  const day = Number(dayA ?? dayB ?? dayC);
  const hour = match[12] ? hour24(Number(match[10]), `${match[12]}M`) : Number(match[10]);
  const minute = Number(match[11]);
  if (month === undefined || hour === undefined) return undefined;
  const zone = match[13];
  const region = zone ? REGION_ZONES[zone] : timeZone;
  if (!zone || region) {
    return region ? zonedWallTime({ year, month, day, hour, minute }, region) : undefined;
  }
  const offset = ZONE_OFFSETS[zone];
  if (offset === undefined) return undefined;
  const ms = checkedUtc(year, month, day, hour, minute);
  if (ms === undefined) return undefined;
  return new Date(ms - offsetMinutes(offset) * 60_000).toISOString();
}

/** The warning a reader gives when due cells it found showed no date it could read. */
export function unreadableDeadlines(count: number): string[] {
  if (!count) return [];
  return [
    `${count} ${count === 1 ? "deadline" : "deadlines"} could not be read; check the time zone and date format.`,
  ];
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
  // A session id in the path (";jsessionid=...") changes every visit too.
  return withoutLinkSecrets(url.href);
}
