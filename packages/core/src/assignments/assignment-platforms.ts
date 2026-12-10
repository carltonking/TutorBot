import type {
  AssignmentPlatformId,
  AssignmentStatus,
  AssignmentType,
  SchoolPlatformId,
} from "@rakazo/contracts";

/**
 * A site assignments come from. Homework platforms every school shares list their hosts here; a
 * learning platform a school runs on its own address (Canvas, Brightspace, Moodle and so on) has
 * no fixed host, so its assignments are only read from the student's saved school site.
 */
export type AssignmentPlatform = {
  id: AssignmentPlatformId;
  name: string;
  /** Hosts the platform serves every school from; a subdomain of one counts too. */
  hosts: readonly string[];
  /** Platforms its sign-in opens courses on, so reading one of them is reading this site. */
  opensOn?: readonly AssignmentPlatformId[];
};

export const ASSIGNMENT_PLATFORMS: readonly AssignmentPlatform[] = [
  { id: "canvas", name: "Canvas", hosts: ["instructure.com"] },
  { id: "brightspace", name: "Brightspace", hosts: ["brightspace.com"] },
  { id: "google_classroom", name: "Google Classroom", hosts: ["classroom.google.com"] },
  { id: "moodle", name: "Moodle", hosts: [] },
  { id: "blackboard", name: "Blackboard", hosts: ["blackboard.com"] },
  { id: "schoology", name: "Schoology", hosts: ["schoology.com"] },
  { id: "sakai", name: "Sakai", hosts: [] },
  {
    id: "gradescope",
    name: "Gradescope",
    hosts: ["gradescope.com", "gradescope.ca", "gradescope.eu"],
  },
  { id: "webassign", name: "WebAssign", hosts: ["webassign.net"] },
  { id: "mindtap", name: "MindTap", hosts: ["cengage.com"] },
  { id: "cengage", name: "Cengage", hosts: ["cengage.com"], opensOn: ["webassign"] },
  {
    id: "pearson",
    name: "Pearson",
    hosts: [
      "pearson.com",
      "pearsoned.com",
      "mylabmastering.com",
      "pearsoncmg.com",
      "pearsonmylabandmastering.com",
      "mathxl.com",
      "mylabsplus.com",
      "masteringphysics.com",
      "masteringchemistry.com",
      "masteringbiology.com",
      "masteringengineering.com",
      "masteringaandp.com",
      "masteringastronomy.com",
    ],
  },
  {
    id: "connect",
    name: "McGraw Hill Connect",
    hosts: [
      "connect.mheducation.com",
      "newconnect.mheducation.com",
      "ezto.mheducation.com",
      "learning.mheducation.com",
    ],
  },
  { id: "aleks", name: "ALEKS", hosts: ["aleks.com"] },
  { id: "wileyplus", name: "WileyPLUS", hosts: ["wileyplus.com", "education.wiley.com"] },
  { id: "zybooks", name: "zyBooks", hosts: ["zybooks.com"] },
  { id: "top_hat", name: "Top Hat", hosts: ["tophat.com"] },
  { id: "achieve", name: "Achieve", hosts: ["achieve.macmillanlearning.com"] },
  { id: "sapling", name: "Sapling Learning", hosts: ["saplinglearning.com"] },
  { id: "perusall", name: "Perusall", hosts: ["perusall.com"] },
  { id: "prairielearn", name: "PrairieLearn", hosts: ["prairielearn.com", "prairielearn.org"] },
  { id: "edstem", name: "Ed", hosts: ["edstem.org"] },
  { id: "other", name: "Other", hosts: [] },
];

export function assignmentPlatform(id: AssignmentPlatformId): AssignmentPlatform {
  return (
    ASSIGNMENT_PLATFORMS.find((platform) => platform.id === id) ?? ASSIGNMENT_PLATFORMS.at(-1)!
  );
}

export function assignmentPlatformName(id: AssignmentPlatformId): string {
  return assignmentPlatform(id).name;
}

/** A school site's platform is also an assignment platform under the same id. */
export function schoolSiteAssignmentPlatform(id: SchoolPlatformId): AssignmentPlatformId {
  return id;
}

/** Whether `host` is `site` or one of its subdomains (never a look-alike such as `evilsite.com`). */
export function hostWithin(host: string, site: string): boolean {
  const h = host.toLowerCase();
  const s = site.toLowerCase();
  // An empty site would make ".".endsWith match any host written with a trailing dot.
  if (!s || s.startsWith(".")) return false;
  return h === s || h.endsWith(`.${s}`);
}

/**
 * The platform a page belongs to, from its address: a homework platform by its shared host, or a
 * saved school site by its own host. Undefined when the page is on neither, so nothing is saved
 * from a site the student never added.
 */
export function platformForPage(
  pageUrl: string,
  schoolSites: readonly { platform: SchoolPlatformId; url: string }[],
): { platform: AssignmentPlatformId; host: string } | undefined {
  const page = httpsUrl(pageUrl);
  if (!page) return undefined;
  const homework = homeworkPlatformFor(page.hostname);
  // A saved school site wins: its host is exactly what the student added. One saved as "other" on
  // a homework platform's host is that platform, so its assignments keep the platform's name.
  for (const site of schoolSites) {
    const siteUrl = httpsUrl(site.url);
    if (!siteUrl || !hostWithin(page.hostname, siteUrl.hostname)) continue;
    if (site.platform === "other" && homework) return homework;
    return { platform: schoolSiteAssignmentPlatform(site.platform), host: siteUrl.hostname };
  }
  if (!homework) return undefined;
  // A homework platform saved under its own name keeps that name on its other hosts too, such as
  // Cengage saved at its login page and read on its learning path's host.
  const saved = schoolSites.find((site) => {
    const siteUrl = site.platform === "other" ? undefined : httpsUrl(site.url);
    return siteUrl && homeworkPlatformFor(siteUrl.hostname)?.host === homework.host;
  });
  return saved ? { ...homework, platform: schoolSiteAssignmentPlatform(saved.platform) } : homework;
}

function homeworkPlatformFor(
  hostname: string,
): { platform: AssignmentPlatformId; host: string } | undefined {
  for (const platform of ASSIGNMENT_PLATFORMS) {
    const host = platform.hosts.find((candidate) => hostWithin(hostname, candidate));
    if (host) return { platform: platform.id, host };
  }
  return undefined;
}

/** Ids that name one site: MindTap is a path inside Cengage, and readers tell them apart by page. */
const PLATFORM_FAMILIES: readonly (readonly string[])[] = [["cengage", "mindtap"]];

/** The ids that name the same site as `id`, `id` included; the first is the one coverage uses. */
export function platformFamily(id: string): readonly string[] {
  return PLATFORM_FAMILIES.find((family) => family.includes(id)) ?? [id];
}

/** Whether two platform ids name the same site, such as Cengage and its MindTap path. */
export function samePlatformFamily(left: string, right: string): boolean {
  return platformFamily(left).includes(right);
}

/** Learning platforms each school runs at its own address, though some share a parent host. */
const PER_SCHOOL_PLATFORMS: ReadonlySet<string> = new Set([
  "canvas",
  "brightspace",
  "moodle",
  "blackboard",
  "schoology",
]);

/**
 * The site a page counts toward when a sync tallies what it read. Saved school sites are expected
 * through this same function, so the two always agree. A homework platform is one site whichever
 * of its hosts, subdomains or login pages the address is on (Gradescope saved at
 * "www.gradescope.com", Cengage saved at its login page), named by its first host. A school's own
 * learning platform is its saved site's host.
 */
export function syncSiteFor(
  pageUrl: string,
  schoolSites: readonly { platform: SchoolPlatformId; url: string }[],
): { platform: AssignmentPlatformId; host: string } | undefined {
  const site = platformForPage(pageUrl, schoolSites);
  if (!site) return undefined;
  const platform = platformFamily(site.platform)[0] as AssignmentPlatformId;
  const homework = homeworkPlatformFor(site.host);
  if (!homework || PER_SCHOOL_PLATFORMS.has(homework.platform))
    return { platform, host: site.host };
  return { platform, host: assignmentPlatform(homework.platform).hosts[0]! };
}

/** Query parameter names that carry a login or session; they change every visit, so they are never saved. */
const SECRET_QUERY_PARAMS = new Set([
  "token",
  "session",
  "sessionid",
  "sid",
  "ticket",
  "auth",
  "code",
  "sesskey",
  "jwt",
  "signature",
  "sig",
  "csrf",
  "key",
  "password",
  "secret",
  "verifier",
  "otp",
  "hmac",
  "key-pair-id",
  "policy",
  "x-amz-signature",
  "x-amz-credential",
  "x-amz-security-token",
  "x-goog-signature",
  "x-goog-credential",
  "googleaccessid",
  "oauth_signature",
  "relaystate",
  "pw",
  "passwd",
  "nonce",
  "session_state",
]);

/** A key, secret, signature or sign-in assertion, whatever the name is prefixed with. */
const SECRET_PARAM_PART = /(?:^|[_-])(?:api[_-]?key|secret|signature|assertion|saml)/i;

/** A password by another name ("UserPass", "user_password", "passwd"): the name ends in pass. */
const PASSWORD_PARAM = /pass(?:word|wd)?$/i;

/** A session id some servers put in the path itself (";jsessionid=..."). */
const PATH_SESSION = /;(?:jsessionid|sessionid|sid|phpsessid)=[^/;]*/gi;

/** Drops the session parts of an address, in its path and query; says whether it dropped any. */
function dropSessionParts(url: URL): boolean {
  const path = url.pathname.replace(PATH_SESSION, "");
  const pathDropped = path !== url.pathname;
  url.pathname = path;
  return dropSecretParams(url.searchParams) || pathDropped;
}

/**
 * Drops session-like parameters from a fragment that carries a query: an app route
 * ("#/route?x=1"), or parameters a sign-in redirect leaves ("#access_token=..."). Says whether it
 * dropped any.
 */
function dropHashSecrets(url: URL): boolean {
  const hash = url.hash.slice(1);
  const queryAt = hash.indexOf("?");
  const query = queryAt >= 0 ? hash.slice(queryAt + 1) : hash.includes("=") ? hash : undefined;
  if (query === undefined) return false;
  const params = new URLSearchParams(query);
  if (!dropSecretParams(params)) return false;
  const kept = params.toString();
  url.hash = queryAt >= 0 ? `${hash.slice(0, queryAt)}${kept ? `?${kept}` : ""}` : kept;
  return true;
}

/**
 * A saved link without the login or session parts it may carry in its path, query or fragment,
 * for links saved before those parts were dropped at save. Everything else stays as it was.
 */
export function withoutLinkSecrets(raw: string): string {
  if (!URL.canParse(raw)) return raw;
  const url = new URL(raw);
  const dropped = dropSessionParts(url);
  return dropHashSecrets(url) || dropped ? url.href : raw;
}

/**
 * Drops session-like parameters by their whole name, or by a part that names a key, secret or
 * signature ("client_secret", "X-Api-Key"); "assessmentId" and "itemKey" stay.
 */
function dropSecretParams(params: URLSearchParams): boolean {
  let dropped = false;
  for (const name of [...params.keys()]) {
    if (
      SECRET_QUERY_PARAMS.has(name.toLowerCase()) ||
      /token$/i.test(name) ||
      PASSWORD_PARAM.test(name) ||
      SECRET_PARAM_PART.test(name)
    ) {
      params.delete(name);
      dropped = true;
    }
  }
  return dropped;
}

/**
 * The assignment's own page as it may be saved, and whether cleaning it dropped part of the
 * address (then the link alone may no longer tell two assignments apart). HTTPS, no user name or
 * password, no session-like query parameters (they would make every sync save the same page as a
 * new assignment), and on the platform's host. A fragment stays only when it is the page's route
 * ("#/course/1/assignment/77"). Undefined for anything else, including a link to another site or
 * to a non-standard port.
 */
export function cleanAssignmentLink(
  raw: string,
  host: string,
): { url: string; dropped: boolean } | undefined {
  const url = httpsUrl(raw);
  if (!url || !hostWithin(url.hostname, host)) return undefined;
  let dropped = dropSessionParts(url);
  if (url.hash.startsWith("#/")) {
    if (dropHashSecrets(url)) dropped = true;
  } else {
    url.hash = "";
  }
  return { url: url.href, dropped };
}

/** Query parameters that pick a page, a sort or a view of a list rather than the list itself. */
const LIST_VIEW_PARAMS = /^(?:page|per_page|pagesize|page_size|offset|start|limit|sort|order|_)$/i;

/** WebAssign puts a timestamp of the visit in these parameters, so they never name a list. */
const WEBASSIGN_VISIT_PARAMS = /^[xdtc]$/i;

/**
 * The list a page shows, whichever page, sort or view of it: its host, path and the rest of its
 * query, with session parts and the fragment dropped. Two reads of the same list give the same
 * key, so an assignment remembers the list it was last read on.
 */
export function assignmentListKey(pageUrl: string): string | undefined {
  if (!URL.canParse(pageUrl)) return undefined;
  const url = new URL(withoutLinkSecrets(pageUrl));
  const webassign = assignmentPlatform("webassign").hosts.some((host) =>
    hostWithin(url.hostname, host),
  );
  const params = [...url.searchParams].filter(
    ([name]) => !LIST_VIEW_PARAMS.test(name) && !(webassign && WEBASSIGN_VISIT_PARAMS.test(name)),
  );
  params.sort(([a, av], [b, bv]) => a.localeCompare(b) || av.localeCompare(bv));
  const query = new URLSearchParams(params).toString();
  const path = url.pathname.replace(/\/+$/, "") || "/";
  return `${url.hostname.toLowerCase().replace(/^www\./, "")}${path}${query ? `?${query}` : ""}`;
}

/**
 * A stored list key as assignmentListKey writes it now: keys stored before a secret or per-visit
 * parameter was dropped lose it here, so the same list is one key and no secret is kept.
 */
export function currentAssignmentListKey(key: string): string {
  return assignmentListKey(`https://${key}`) ?? key;
}

/** The address {@link cleanAssignmentLink} keeps. */
export function assignmentDeepLink(raw: string, host: string): string | undefined {
  return cleanAssignmentLink(raw, host)?.url;
}

function httpsUrl(raw: string): URL | undefined {
  if (!URL.canParse(raw)) return undefined;
  const url = new URL(raw);
  // A custom port (":8443") is not the platform's own site.
  if (url.protocol !== "https:" || url.username || url.password || url.port) return undefined;
  return url;
}

/**
 * One assignment as read from a platform page, by a parser or by a bot. The sync turns readings
 * into saved assignments and never deletes one a reading leaves out.
 */
export type AssignmentReading = {
  platform: AssignmentPlatformId;
  /** The platform's own id for the assignment, when the page shows one. */
  externalId?: string;
  courseName: string;
  courseCode?: string;
  term?: string;
  title: string;
  type?: AssignmentType;
  /**
   * ISO time; undefined when the page shows none or one that can't be read exactly, and null when
   * the page shows the work has no due date, so a date it had is cleared.
   */
  dueAt?: string | null;
  status: AssignmentStatus;
  score?: number;
  points?: number;
  /** The assignment's own page on the platform. */
  url?: string;
  /**
   * Set when the link alone doesn't tell this assignment apart: several read together link to
   * this same page (an announcement or a syllabus that lists them), or cleaning the link dropped
   * part of its address.
   */
  linkShared?: boolean;
  /** The list page it was read on (assignmentListKey); none for a save from no page. */
  listKey?: string;
};

/** A course code as catalogs write it, such as "MATH-UA 122" or "CS 101". */
const COURSE_CODE = /\b([A-Z]{2,5}(?:-[A-Z]{2})?)\s?(\d{2,4}[A-Z]?)\b/;

/** The course code in a course's name, when it has one. */
export function courseCodeIn(text: string): string | undefined {
  const match = text.match(COURSE_CODE);
  return match ? `${match[1]} ${match[2]}` : undefined;
}

/** A course's name without its catalog code, such as "Intro to CS" for "CSCI-UA 101 Intro to CS". */
export function courseNameWithoutCode(name: string): string {
  return name
    .replace(new RegExp(`${COURSE_CODE.source}(?:\\.\\d+)?`), "")
    .replace(/^[\s:,.()-]+|[\s:,.()-]+$/g, "")
    .replace(/\(\s*\)/g, "")
    .trim();
}

/**
 * The key that puts one course's assignments together across platforms: its code when known
 * (each platform names a course differently but shows the same code), else its name.
 */
export function assignmentCourseKey(reading: Pick<AssignmentReading, "courseName" | "courseCode">) {
  const code = reading.courseCode ?? courseCodeIn(reading.courseName);
  if (code) return `code:${code.toUpperCase().replace(/\s+/g, " ")}`;
  return assignmentCourseNameKey(reading.courseName);
}

/** The key a course has by its name alone, before any platform showed its code. */
export function assignmentCourseNameKey(courseName: string): string {
  return `name:${courseName.trim().toLowerCase().replace(/\s+/g, " ")}`;
}

/** A title as compared when matching a reading to a saved assignment: case and spacing ignored. */
export function assignmentTitleKey(title: string): string {
  return title.trim().toLowerCase().replace(/\s+/g, " ");
}

/**
 * The key a new assignment is saved under: the platform's id for the assignment, else its own
 * page, else its course and title (a platform that shows neither, or a page several assignments
 * share). A saved assignment keeps the key it was first saved under until an id becomes known, so
 * the save matches readings to saved rows by more than this key (see saveAssignmentReadings).
 */
export function assignmentSourceKey(reading: AssignmentReading): string {
  if (reading.externalId) return `id:${reading.externalId}`;
  if (reading.url && !reading.linkShared) return `url:${reading.url}`;
  return assignmentTitleSourceKey(reading);
}

/** The course-and-title key, for an assignment whose id and link don't tell it apart. */
export function assignmentTitleSourceKey(
  reading: Pick<AssignmentReading, "courseName" | "courseCode" | "title">,
): string {
  return `title:${assignmentCourseKey(reading)}:${reading.title.trim().toLowerCase()}`;
}

/** A guess at the kind of work from its title, for pages that don't say. */
export function assignmentTypeFromTitle(title: string): AssignmentType {
  if (/quiz/i.test(title)) return "quiz";
  if (/exam|final|midterm/i.test(title)) return "exam";
  if (/project/i.test(title)) return "project";
  if (/\blab\b/i.test(title)) return "lab";
  if (/reading|read chapter/i.test(title)) return "reading";
  if (/discussion|reflection/i.test(title)) return "discussion";
  return "homework";
}
