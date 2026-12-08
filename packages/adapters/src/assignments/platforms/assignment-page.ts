import type { AssignmentPlatformId } from "@rakazo/contracts";
import type { AssignmentReading } from "@rakazo/core";
import { assignmentPlatform, hostWithin } from "@rakazo/core";
import { BRIGHTSPACE_ASSIGNMENT_LIST_PATH, readBrightspace } from "./brightspace.js";
import { readCengage } from "./cengage.js";
import { readGradescope } from "./gradescope.js";
import type { PageParserInput, PageParserResult } from "./page-dom.js";
import { readPearson } from "./pearson.js";
import { readWebAssign } from "./webassign.js";

export type AssignmentPageResult = {
  platform: AssignmentPlatformId;
  readings: AssignmentReading[];
  warnings: string[];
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
    (url.protocol === "https:" && BRIGHTSPACE_ASSIGNMENT_LIST_PATH.test(url.pathname))
  ) {
    return "brightspace";
  }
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
}): Promise<AssignmentPageResult | undefined> {
  if (!URL.canParse(input.url)) return undefined;
  const url = new URL(input.url);

  // Refuse pages that would make the DOM parser crawl, before building any DOM.
  if (
    input.html.length > MAX_PAGE_CHARS ||
    nestingDepth(input.html, MAX_PAGE_DEPTH) > MAX_PAGE_DEPTH
  ) {
    const platform = detectPlatform(url, () => input.html.includes("mtevo-ui"));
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
  const platform = detectPlatform(url, () => Boolean(document.querySelector("#mtevo-ui")));
  if (!platform) return undefined;

  const page: PageParserInput = { document, url, now: input.now, timeZone: input.timeZone };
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
    case "mindtap":
    case "cengage":
      result = readCengage(page, platform);
      break;
    default:
      return undefined;
  }
  return { platform, ...result };
}
