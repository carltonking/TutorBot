import { BotSecretAuth } from "@rakazo/contracts";
import { hostWithin, syncSiteFor } from "@rakazo/core";
import type { AssignmentOwner, CoveredSite, PrismaClient, SiteCourse } from "@rakazo/db";
import { siteReadSince } from "@rakazo/db";
import { vaultFields } from "../secrets/vault/vault-access.js";
import type { SavedSchoolSite } from "./assignment-sync.js";

/** A page's markup asks for a password: a sign-in page, never an assignment list. */
export function isSignInPage(html: string): boolean {
  return /<input\b[^>]*\btype\s*=\s*["']?password\b/i.test(html);
}

/**
 * The Vault logins that sign in to a page: one saved for the page's own host, or one saved as the
 * school site the page counts toward. Names only; the values never leave the Vault.
 */
export async function loginsForPage(
  prisma: Pick<PrismaClient, "vaultCredential" | "spaceSettingOverride">,
  owner: AssignmentOwner,
  pageUrl: string,
  sites: readonly SavedSchoolSite[],
): Promise<string[]> {
  if (!URL.canParse(pageUrl)) return [];
  const host = new URL(pageUrl).hostname;
  const site = syncSiteFor(pageUrl, sites);
  const rows = await prisma.vaultCredential.findMany({
    where: await vaultFields(prisma, owner),
    select: { name: true, origin: true, auth: true },
  });
  const names = rows
    .filter((row) => BotSecretAuth.safeParse(row.auth).data?.type === "login")
    .filter((row) => {
      const origin = URL.canParse(row.origin) ? new URL(row.origin).hostname : "";
      return origin && (hostWithin(host, origin) || hostWithin(origin, host));
    })
    .map((row) => row.name);
  for (const saved of sites)
    if (site && syncSiteFor(saved.url, sites)?.host === site.host) names.push(saved.login);
  return [...new Set(names)];
}

/** What a sign-in page tells the bot to do, naming the saved login to fill. */
export function signInHint(logins: readonly string[]): string {
  return logins.length
    ? `This is a sign-in page, so no list was read. Fill the saved login ${logins.join(" or ")} with browser_act fill_secret, then open the assignment list again.`
    : "This is a sign-in page, so no list was read. No login is saved for it: ask the learner with request_takeover.";
}

/**
 * The page that lists a course's assignments, from one of its assignments' links where the
 * address shows the course: a "/courses/<id>" path, or a Brightspace "ou" course id. Otherwise
 * the assignment's own link, which is in the course.
 */
export function courseListLink(link: string): string {
  if (!URL.canParse(link)) return link;
  const url = new URL(link);
  const course = url.pathname.match(/^\/courses\/\d+/)?.[0];
  if (course) return `${url.origin}${course}`;
  const ou = url.searchParams.get("ou");
  if (url.pathname.startsWith("/d2l/") && ou && /^\d+$/.test(ou))
    return `${url.origin}/d2l/lms/dropbox/user/folders_list.d2l?ou=${ou}`;
  return link;
}

/** A course's quizzes list, from one of its quizzes' links on the Brightspace "ou" course id. */
export function courseQuizListLink(link: string): string {
  if (!URL.canParse(link)) return link;
  const url = new URL(link);
  const ou = url.searchParams.get("ou");
  return ou && /^\d+$/.test(ou)
    ? `${url.origin}/d2l/lms/quizzing/user/quizzes_list.d2l?ou=${ou}`
    : link;
}

/** Where to find a course not read: its assignment list and, when unread, its quizzes list. */
function courseHint(course: SiteCourse): string {
  const places: string[] = [];
  // Only the quizzes list is named when the assignments were read and only the quizzes were not.
  if (course.link && !(course.assignmentsRead && !course.quizzesRead))
    places.push(courseListLink(course.link));
  if (!course.quizzesRead && course.quizLink)
    places.push(`quizzes: ${courseQuizListLink(course.quizLink)}`);
  return places.length ? `${course.name} (${places.join("; ")})` : course.name;
}

/**
 * Where to go for each site this run did not read whole: the saved site's address and login to
 * fill for a site not read at all, and the courses seen on it lately that the run did not reach,
 * each with a page to find it by.
 */
export function unreadSiteHints(
  sites: readonly CoveredSite[],
  since: Date | null,
  saved: readonly SavedSchoolSite[],
): string[] {
  return sites.flatMap((site) => {
    const read = siteReadSince(site, since);
    const courses = site.courses
      .filter((course) => !read || !course.read)
      .map(courseHint);
    if (read && !courses.length) return [];
    const parts = [`${site.host}:`];
    if (!read) {
      const school = saved.find((entry) => syncSiteFor(entry.url, saved)?.host === site.host);
      parts.push(school ? `not read. Open ${school.url}.` : "not read.");
      if (school)
        parts.push(
          `When it asks to sign in, fill the saved login ${school.login} with browser_act fill_secret.`,
        );
    }
    if (courses.length)
      parts.push(
        `${read ? "Courses not read this run" : "Courses seen there"}: ${courses.join(", ")}.`,
      );
    return [parts.join(" ")];
  });
}
