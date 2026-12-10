import type { AssignmentPlatformId } from "@rakazo/contracts";
import type { AssignmentReading } from "@rakazo/core";
import { assignmentPlatform, hostWithin } from "@rakazo/core";
import type { CourseUpdatePost } from "./announcements/announcements.js";
import { readCourseUpdatesPage } from "./announcements/announcements.js";
import { BLACKBOARD_CONTENT_PATH, BLACKBOARD_GRADES_PATH, readBlackboard } from "./blackboard.js";
import { BLACKBOARD_CALENDAR_PATH } from "./blackboard-json.js";
import {
  BRIGHTSPACE_ASSIGNMENT_LIST_PATH,
  BRIGHTSPACE_QUIZ_LIST_PATH,
  readBrightspace,
} from "./brightspace.js";
import { readCanvas } from "./canvas.js";
import { readCengage } from "./cengage.js";
import { readGoogleClassroom } from "./google-classroom.js";
import { readGradescope } from "./gradescope.js";
import { readMoodle } from "./moodle.js";
import type { PageParserInput, PageParserResult } from "./page-dom.js";
import { readPearson } from "./pearson.js";
import { readSakai, SAKAI_LIST_SELECTOR } from "./sakai.js";
import { readSchoology } from "./schoology.js";
import { readWebAssign } from "./webassign.js";

export type AssignmentPageResult = {
  platform: AssignmentPlatformId;
  readings: AssignmentReading[];
  warnings: string[];
  listFound?: boolean;
  listComplete?: boolean;
  /** Announcements, when the page is a course's announcements rather than its assignments. */
  updates?: CourseUpdatePost[];
};

/** Whether the address is on one of the platform's shared hosts (or a subdomain of one). */
function onPlatformHost(url: URL, platform: AssignmentPlatformId): boolean {
  return assignmentPlatform(platform).hosts.some((host) => hostWithin(url.hostname, host));
}

/** Pages bigger than this are refused: parsing 20 MB of text took jsdom about 7 seconds. Real course pages are well under 2 MB. */
export const MAX_PAGE_CHARS = 5_000_000;
/** Pages nested deeper than this are refused: jsdom took 8 seconds on 5,000 nested tags. Real pages stay under about 60. */
export const MAX_PAGE_DEPTH = 400;

/** Tags that never have a closing tag, so they do not nest. */
const VOID_TAGS = new Set([
  "area",
  "base",
  "br",
  "col",
  "embed",
  "hr",
  "img",
  "input",
  "link",
  "meta",
  "source",
  "track",
  "wbr",
]);

/**
 * How deeply the markup nests, counted with one cheap pass over the tags (no DOM is built, so
 * hostile input cannot make this slow). It stops counting as soon as the limit is passed.
 */
function nestingDepth(html: string, limit: number): number {
  let depth = 0;
  const tag = /<(\/?)([a-zA-Z][a-zA-Z0-9-]*)[^>]*?(\/?)>/g;
  for (const match of html.matchAll(tag)) {
    const name = (match[2] ?? "").toLowerCase();
    if (match[1]) depth = Math.max(0, depth - 1);
    else if (!match[3] && !VOID_TAGS.has(name)) {
      depth++;
      if (depth > limit) return depth;
    }
  }
  return depth;
}

/** Which platform's parser should read this page, judged by its address and a few page markers. */
function detectPlatform(
  url: URL,
  hasMindtapMarker: () => boolean,
  savedAs?: AssignmentPlatformId,
  structure?: () => AssignmentPlatformId | undefined,
): AssignmentPlatformId | undefined {
  if (onPlatformHost(url, "gradescope")) return "gradescope";
  if (onPlatformHost(url, "webassign")) return "webassign";
  if (onPlatformHost(url, "pearson")) return "pearson";
  if (onPlatformHost(url, "cengage")) {
    // MindTap's learning path carries this marker; other Cengage pages are the older shell.
    return hasMindtapMarker() ? "mindtap" : "cengage";
  }
  // Brightspace runs on each school's own address, so an assignment-list page on any https host
  // counts too.
  if (
    onPlatformHost(url, "brightspace") ||
    (url.protocol === "https:" &&
      (BRIGHTSPACE_ASSIGNMENT_LIST_PATH.test(url.pathname) ||
        BRIGHTSPACE_QUIZ_LIST_PATH.test(url.pathname)))
  ) {
    return "brightspace";
  }
  // Canvas, Moodle and Blackboard run on school addresses too: the platform the student saved the
  // site under names the reader, and a page's own structure names it for a site saved as "other".
  // The caller has already checked that the site may be read.
  if (savedAs && SAVED_SITE_READERS.has(savedAs)) return savedAs;
  if (onPlatformHost(url, "canvas")) return "canvas";
  if (onPlatformHost(url, "blackboard")) return "blackboard";
  if (onPlatformHost(url, "schoology")) return "schoology";
  if (onPlatformHost(url, "google_classroom")) return "google_classroom";
  if (
    /^\/api\/v1\/(?:courses\/\d+\/assignments|planner\/items|users\/self\/todo)\/?$/.test(
      url.pathname,
    )
  ) {
    return "canvas";
  }
  if (
    BLACKBOARD_GRADES_PATH.test(url.pathname) ||
    BLACKBOARD_CONTENT_PATH.test(url.pathname) ||
    BLACKBOARD_CALENDAR_PATH.test(url.pathname)
  ) {
    return "blackboard";
  }
  return structure?.();
}

/** Platforms with no shared host whose reader a saved school site selects on any address. */
const SAVED_SITE_READERS: ReadonlySet<AssignmentPlatformId> = new Set([
  "brightspace",
  "canvas",
  "moodle",
  "blackboard",
  "schoology",
  "sakai",
  "google_classroom",
]);

/** Whether a page is Canvas, Moodle or Sakai, from markup each puts on every page. */
function platformFromStructure(document: Document): AssignmentPlatformId | undefined {
  if (document.querySelector("#application.ic-app, body.ic-app")) return "canvas";
  if (document.querySelector('body[id^="page-"][class*="path-"]')) return "moodle";
  if (document.querySelector(SAKAI_LIST_SELECTOR)) return "sakai";
  return undefined;
}

/**
 * Reads the assignments shown on a saved page of a supported platform. The page is parsed with
 * scripts off, so nothing in it runs. Undefined when no parser recognises the page.
 */
export async function readAssignmentPage(input: {
  html: string;
  url: string;
  now: Date;
  timeZone: string;
  /** The platform the student saved this school site under, when the page is on a saved site. */
  savedAs?: AssignmentPlatformId;
}): Promise<AssignmentPageResult | undefined> {
  if (!URL.canParse(input.url)) return undefined;
  const url = new URL(input.url);

  // Refuse pages that would make the DOM parser crawl, before building any DOM.
  if (
    input.html.length > MAX_PAGE_CHARS ||
    nestingDepth(input.html, MAX_PAGE_DEPTH) > MAX_PAGE_DEPTH
  ) {
    const platform = detectPlatform(url, () => input.html.includes("mtevo-ui"), input.savedAs);
    return platform
      ? {
          platform,
          readings: [],
          warnings: ["This page is too large or too deeply nested to read safely."],
        }
      : undefined;
  }

  // jsdom is loaded only when a page is actually read (it is an optional, heavy package).
  const { JSDOM } = await import("jsdom");
  const { document } = new JSDOM(input.html, { url: url.href }).window;
  const platform = detectPlatform(
    url,
    () => Boolean(document.querySelector("#mtevo-ui")),
    input.savedAs,
    () => platformFromStructure(document),
  );
  if (!platform) return undefined;

  const locale = document.documentElement.lang.trim() || undefined;
  const page: PageParserInput = {
    document,
    url,
    now: input.now,
    timeZone: input.timeZone,
    ...(locale ? { locale } : {}),
  };
  const posts = readCourseUpdatesPage(page, platform);
  if (posts) return { platform, readings: [], warnings: posts.warnings, updates: posts.updates };
  let result: PageParserResult<AssignmentReading>;
  switch (platform) {
    case "gradescope":
      result = readGradescope(page);
      break;
    case "webassign":
      result = readWebAssign(page);
      break;
    case "brightspace":
      result = readBrightspace(page);
      break;
    case "pearson":
      result = readPearson(page);
      break;
    case "canvas":
      result = readCanvas(page);
      break;
    case "moodle":
      result = readMoodle(page);
      break;
    case "blackboard":
      result = readBlackboard(page);
      break;
    case "schoology":
      result = readSchoology(page);
      break;
    case "google_classroom":
      result = readGoogleClassroom(page);
      break;
    case "sakai":
      result = readSakai(page);
      break;
    case "mindtap":
    case "cengage":
      result = readCengage(page, platform);
      break;
    default:
      return undefined;
  }
  // A site saved as "other" stays other, whatever its pages look like, so its rows never join
  // a real Canvas or Moodle course by its code.
  const saved: AssignmentPlatformId | undefined = input.savedAs === "other" ? "other" : undefined;
  const readings = result.readings.map((reading) => ({
    ...reading,
    title: reading.title.slice(0, MAX_TITLE_CHARS),
    ...(saved ? { platform: saved } : {}),
  }));
  return { ...result, platform, readings };
}

/** The longest title a reader keeps, the same as a bot's save allows. */
const MAX_TITLE_CHARS = 300;
