import type { SchoolPlatformId } from "@rakazo/contracts";
import { otherSiteOrigin, VAULT_ALSO_ON_LIMIT } from "@rakazo/contracts";

/**
 * A learning platform a student signs in to on the web. Bots open its address in their browser and
 * sign in with the Vault login saved for it, so no platform needs an app registered by the school.
 */
export type SchoolPlatform = {
  id: SchoolPlatformId;
  name: string;
  /** The one address every school shares, so the student types none. */
  url?: string;
  /** A school's own address on a platform that hosts each school under a subdomain. */
  template?: `https://{school}.${string}`;
  /** What a school's address looks like, shown where it is typed. */
  example: string;
  /**
   * Sign-in pages the platform itself sends everyone to, which the login fills on as well. Most
   * schools sign in through their own single sign-on page instead, which the student adds.
   */
  signIn: readonly string[];
};

// Learning platforms first, ordered by how many students use each, then homework platforms; Other
// last. Every id is also an assignment platform id.
export const SCHOOL_PLATFORMS: readonly SchoolPlatform[] = [
  {
    id: "canvas",
    name: "Canvas",
    template: "https://{school}.instructure.com",
    example: "https://yourschool.instructure.com",
    signIn: [],
  },
  {
    id: "google_classroom",
    name: "Google Classroom",
    url: "https://classroom.google.com",
    example: "https://classroom.google.com",
    signIn: ["https://accounts.google.com"],
  },
  {
    id: "brightspace",
    name: "Brightspace",
    template: "https://{school}.brightspace.com",
    example: "https://yourschool.brightspace.com",
    signIn: [],
  },
  {
    id: "blackboard",
    name: "Blackboard",
    template: "https://{school}.blackboard.com",
    example: "https://yourschool.blackboard.com",
    signIn: [],
  },
  { id: "moodle", name: "Moodle", example: "https://moodle.yourschool.edu", signIn: [] },
  {
    id: "schoology",
    name: "Schoology",
    template: "https://{school}.schoology.com",
    example: "https://yourschool.schoology.com",
    signIn: [],
  },
  { id: "sakai", name: "Sakai", example: "https://sakai.yourschool.edu", signIn: [] },
  {
    id: "gradescope",
    name: "Gradescope",
    url: "https://www.gradescope.com",
    example: "https://www.gradescope.com",
    signIn: [],
  },
  {
    id: "webassign",
    name: "WebAssign",
    url: "https://www.webassign.net",
    example: "https://www.webassign.net",
    signIn: [],
  },
  {
    id: "cengage",
    name: "Cengage",
    url: "https://login.cengage.com",
    example: "https://login.cengage.com",
    signIn: [],
  },
  {
    id: "pearson",
    name: "Pearson",
    url: "https://mylabmastering.pearson.com",
    example: "https://mylabmastering.pearson.com",
    signIn: [],
  },
  { id: "other", name: "Other", example: "https://learn.yourschool.edu", signIn: [] },
];

export function schoolPlatform(id: SchoolPlatformId): SchoolPlatform {
  return SCHOOL_PLATFORMS.find((platform) => platform.id === id) ?? SCHOOL_PLATFORMS.at(-1)!;
}

/**
 * The page bots open for a school site, from its address as typed: an HTTPS address without a
 * user name, query or fragment, on a host a login can be saved for. A bare school name fills a
 * platform's template ("umich" on Canvas is https://umich.instructure.com). Undefined when the
 * address can't be a school site, including any plain HTTP one.
 */
export function schoolSiteUrl(id: SchoolPlatformId, typed: string): string | undefined {
  const platform = schoolPlatform(id);
  if (platform.url) return platform.url;
  const text = typed.trim();
  if (!text || text.length > 2048) return undefined;
  const address =
    platform.template && /^[a-z0-9][a-z0-9-]*$/i.test(text)
      ? platform.template.replace("{school}", text.toLowerCase())
      : /^[a-z][a-z0-9+.-]*:/i.test(text)
        ? text
        : `https://${text}`;
  if (!URL.canParse(address)) return undefined;
  const url = new URL(address);
  if (url.protocol !== "https:" || url.username || url.password || !url.hostname.includes("."))
    return undefined;
  if (!otherSiteOrigin(url.origin)) return undefined;
  return url.pathname === "/" ? url.origin : `${url.origin}${url.pathname.replace(/\/+$/, "")}`;
}

/**
 * Where a school site's login is saved and also fills: its own site, then the platform's sign-in
 * pages and the school's sign-in page as typed (often single sign-on on another host). Undefined
 * when the typed sign-in page can't be saved for a login.
 */
export function schoolSiteLogin(
  id: SchoolPlatformId,
  url: string,
  signInPage: string,
): { origin: string; alsoOn: string[] } | undefined {
  const origin = new URL(url).origin;
  const typed = signInPage.trim();
  const page = typed && otherSiteOrigin(/^https?:/i.test(typed) ? typed : `https://${typed}`);
  if (typed && !page) return undefined;
  const alsoOn = [...new Set([...schoolPlatform(id).signIn, ...(page ? [page] : [])])].filter(
    (site) => site !== origin,
  );
  return { origin, alsoOn: alsoOn.slice(0, VAULT_ALSO_ON_LIMIT) };
}

/** A school site's address as a row shows it: host and path, without the scheme. */
export function schoolSiteAddress(url: string): string {
  return url.replace(/^https:\/\//, "");
}
