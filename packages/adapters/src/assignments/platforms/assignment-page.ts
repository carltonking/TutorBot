import type { AssignmentPlatformId } from "@rakazo/contracts";
import type { AssignmentReading } from "@rakazo/core";
import { assignmentPlatform, hostWithin } from "@rakazo/core";
import { JSDOM } from "jsdom";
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

/** Which platform's parser should read this page, judged by its address and a few page markers. */
function detectPlatform(url: URL, document: Document): AssignmentPlatformId | undefined {
  if (onPlatformHost(url, "gradescope")) return "gradescope";
  if (onPlatformHost(url, "webassign")) return "webassign";
  if (onPlatformHost(url, "pearson")) return "pearson";
  if (onPlatformHost(url, "cengage")) {
    // MindTap's learning path carries this marker; other Cengage pages are the older shell.
    return document.querySelector("#mtevo-ui") ? "mindtap" : "cengage";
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
export function readAssignmentPage(input: {
  html: string;
  url: string;
  now: Date;
  timeZone: string;
}): AssignmentPageResult | undefined {
  if (!URL.canParse(input.url)) return undefined;
  const url = new URL(input.url);
  const { document } = new JSDOM(input.html, { url: url.href }).window;
  const platform = detectPlatform(url, document);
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
