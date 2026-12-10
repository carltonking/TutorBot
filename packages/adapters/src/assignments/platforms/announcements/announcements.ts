import type { AssignmentPlatformId } from "@rakazo/contracts";
import { jsonBody, ownPageLink } from "../lms-common.js";
import type { PageParserInput } from "../page-dom.js";
import { courseFields, first, text } from "../page-dom.js";

/**
 * One announcement as a page showed it: the `CourseUpdateReading` fields minus `platform`, plus
 * `body`, the post's plain text, kept only to tell an edit from the same post.
 */
export type CourseUpdatePost = {
  courseName: string;
  courseCode?: string;
  /**
   * The platform's id for the course, for a source whose JSON does not name it. The sync can swap
   * `courseName` for the saved course with this id; until then `courseName` is "Canvas course 7".
   */
  courseRef?: { canvasCourseId?: string; orgUnitId?: string };
  kind: "announcement";
  title: string;
  url?: string;
  externalId?: string;
  postedAt?: Date;
  editedAt?: Date;
  body?: string;
};

export type CourseUpdatesRead = {
  updates: CourseUpdatePost[];
  warnings: string[];
  /** The page was an announcements list, even an empty one. A sign-in or error page is not. */
  listFound: boolean;
};

type Json = Record<string, unknown>;

const isRecord = (value: unknown): value is Json =>
  !!value && typeof value === "object" && !Array.isArray(value);
const str = (value: unknown): string | undefined =>
  typeof value === "string" && value.trim() ? value.trim() : undefined;
const idOf = (value: unknown): string | undefined =>
  typeof value === "number" || typeof value === "string" ? String(value) : undefined;

const MAX_TITLE = 300;
const MAX_BODY = 2000;
/** What a post with no title is saved as, so it still shows in the class updates. */
const UNTITLED = "Untitled announcement";
/** Canvas lists ten items a page unless `per_page` says otherwise. */
const CANVAS_PER_PAGE = 10;

function clip(value: string, max: number): string {
  return [...value].slice(0, max).join("").trim();
}

function plain(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}

/**
 * The text of an HTML fragment. It is parsed in a document that runs nothing and loads nothing.
 * Block ends and line breaks get a space first, so "<p>a</p><p>b</p>" reads "a b".
 */
function htmlText(document: Document, html: string): string {
  const inert = document.implementation.createHTMLDocument("");
  inert.body.innerHTML = html.replace(/<\/(?:p|div|li|h[1-6]|tr|blockquote)>|<br\s*\/?>/gi, " $&");
  for (const hidden of inert.querySelectorAll("script, style")) hidden.remove();
  return plain(inert.body.textContent ?? "");
}

function isoDate(value: unknown): Date | undefined {
  const raw = str(value);
  if (!raw) return undefined;
  const date = new Date(raw);
  return Number.isNaN(date.getTime()) ? undefined : date;
}

function post(fields: {
  course: ReturnType<typeof courseFields>;
  courseRef?: CourseUpdatePost["courseRef"];
  title: string | undefined;
  url?: string;
  externalId?: string;
  postedAt?: Date;
  editedAt?: Date;
  body?: string;
}): CourseUpdatePost {
  const body = fields.body ? clip(fields.body, MAX_BODY) : "";
  return {
    ...fields.course,
    ...(fields.courseRef ? { courseRef: fields.courseRef } : {}),
    kind: "announcement",
    title: clip(fields.title ?? "", MAX_TITLE) || UNTITLED,
    ...(fields.url ? { url: fields.url } : {}),
    ...(fields.externalId ? { externalId: fields.externalId } : {}),
    ...(fields.postedAt ? { postedAt: fields.postedAt } : {}),
    ...(fields.editedAt ? { editedAt: fields.editedAt } : {}),
    ...(body ? { body } : {}),
  };
}

/** The list a JSON address shows, or the error read for it. */
function jsonList(document: Document, noun: string): { items: unknown[] } | CourseUpdatesRead {
  const { value, error } = jsonBody(document);
  if (error || !Array.isArray(value)) {
    return {
      updates: [],
      warnings: [error ?? `The page is not a list of ${noun}.`],
      listFound: false,
    };
  }
  return { items: value };
}

/**
 * Canvas. Sources: the Canvas Announcements API (`GET /api/v1/announcements?context_codes[]=
 * course_<id>`, returns DiscussionTopic objects with `id`, `title`, `message`, `posted_at`,
 * `delayed_post_at`, `context_code`) and the DiscussionTopic object of the Discussion Topics API
 * (`html_url`, `published`, `last_reply_at`; `GET /api/v1/courses/<id>/discussion_topics?
 * only_announcements=true`), at canvas.instructure.com/doc/api. Neither names the course, only
 * its id, so the course is named like `canvas-json.ts` does, "Canvas course <id>", and `courseRef`
 * carries the id. The docs list no edit date (`last_reply_at` moves on a reply, not an edit), so
 * an edit is told apart by `body`.
 */
function readCanvas(page: PageParserInput): CourseUpdatesRead | undefined {
  const { url, document, now } = page;
  const pathCourse = url.pathname.match(/^\/api\/v1\/courses\/(\d+)\/discussion_topics\/?$/)?.[1];
  const onlyAnnouncements = ["true", "1"].includes(
    url.searchParams.get("only_announcements") ?? "",
  );
  const isAnnouncements = /^\/api\/v1\/announcements\/?$/.test(url.pathname);
  if (!(isAnnouncements || (pathCourse && onlyAnnouncements))) return undefined;

  const list = jsonList(document, "announcements");
  if (!("items" in list)) return list;

  const updates: CourseUpdatePost[] = [];
  let withoutCourse = 0;
  for (const item of list.items) {
    if (!isRecord(item)) continue;
    const courseId = str(item.context_code)?.match(/^course_(\d+)$/)?.[1] ?? pathCourse;
    if (!courseId) {
      withoutCourse++;
      continue;
    }
    const postedAt = isoDate(item.posted_at) ?? isoDate(item.delayed_post_at);
    // A draft, or one scheduled for later, is not yet shown to students.
    if (item.published === false || (!isoDate(item.posted_at) && postedAt && postedAt > now)) {
      continue;
    }
    const message = str(item.message);
    updates.push(
      post({
        course: courseFields(`Canvas course ${courseId}`),
        courseRef: { canvasCourseId: courseId },
        title: str(item.title),
        url: ownPageLink(str(item.html_url), url),
        externalId: idOf(item.id),
        postedAt,
        body: message ? htmlText(document, message) : undefined,
      }),
    );
  }

  const warnings: string[] = [];
  if (withoutCourse) {
    warnings.push(`${withoutCourse} announcement(s) did not say which course they belong to.`);
  }
  const perPage = Number(url.searchParams.get("per_page")) || CANVAS_PER_PAGE;
  if (list.items.length >= perPage) {
    const next = new URL(url.href);
    next.searchParams.set("page", String(Number(url.searchParams.get("page") || 1) + 1));
    warnings.push(
      `Only this page of ${list.items.length} is read. Open ${next.href} and sync it for the rest.`,
    );
  }
  return { updates, warnings, listFound: true };
}

/**
 * Brightspace. Source: the D2L Valence Learning Environment API, "News" resource
 * (docs.valence.desire2learn.com/res/news.html): `GET /d2l/api/le/{version}/{orgUnitId}/news/`
 * returns a plain JSON array of NewsItem (`Id`, `Title`, `Body{Text,Html}`, `CreatedDate`,
 * `LastModifiedDate`, `StartDate`, `IsHidden`, `IsPublished`). The docs give no address for one
 * item, so a post has no `url`. The news page markup is not public and is not read.
 */
function readBrightspace(page: PageParserInput): CourseUpdatesRead | undefined {
  const { url, document } = page;
  const orgUnitId = url.pathname.match(/^\/d2l\/api\/le\/[\d.]+\/(\d+)\/news\/?$/)?.[1];
  if (!orgUnitId) return undefined;

  const list = jsonList(document, "news items");
  if (!("items" in list)) return list;

  const updates: CourseUpdatePost[] = [];
  for (const item of list.items) {
    if (!isRecord(item) || item.IsHidden === true || item.IsPublished === false) continue;
    const created = isoDate(item.CreatedDate);
    const postedAt = isoDate(item.StartDate) ?? created;
    const modified = isoDate(item.LastModifiedDate);
    // The server stamps a new post as modified too; only a later time is an edit.
    const editedAt =
      modified && modified > (created ?? postedAt ?? modified) ? modified : undefined;
    const content = isRecord(item.Body) ? item.Body : {};
    const html = str(content.Html);
    const body = str(content.Text)
      ? plain(str(content.Text) ?? "")
      : html && htmlText(document, html);
    updates.push(
      post({
        course: courseFields(`Brightspace course ${orgUnitId}`),
        courseRef: { orgUnitId },
        title: str(item.Title),
        externalId: idOf(item.Id),
        postedAt,
        editedAt,
        body: body || undefined,
      }),
    );
  }
  return { updates, warnings: [], listFound: true };
}

/** The course's name as `moodle.ts` finds it: breadcrumb link, page header, then the title. */
function moodleCourseName(document: Document): string {
  const crumb = text(document.querySelector('.breadcrumb a[href*="/course/view.php"]'));
  if (crumb) return crumb;
  const header = text(first(document, [".page-header-headings h1", "#page-header h1"]));
  if (header) return header;
  const title = document.title;
  return title.includes(": ") ? title.slice(0, title.indexOf(": ")).trim() : "";
}

/**
 * Moodle's news forum. Sources, from moodle/moodle (main): `mod/forum/view.php` adds the body
 * class `forumtype-<type>`; `mod/forum/templates/discussion_list.mustache` (reached through
 * `news_discussion_list.mustache`) renders `div#discussion-list-<uniqid>`, and per discussion
 * `tr.discussion[data-region=discussion-list-item][data-discussionid]` with the title link in
 * `th.topic a` (`href` to `discuss.php?d=`, full name in `title`) and, in `td.author`, a
 * `core/time_element` `<time data-timestamp>` holding the creation time in Unix seconds. The list
 * shows no text and no edit time (its last time is the latest reply), so there is no `body`.
 */
function readMoodle(page: PageParserInput): CourseUpdatesRead | undefined {
  const { url, document } = page;
  const forumId = url.searchParams.get("id") ?? url.searchParams.get("f");
  if (url.pathname.replace(/\/+$/, "").slice(-19) !== "/mod/forum/view.php" || !forumId) {
    return undefined;
  }
  if (!document.body?.classList.contains("forumtype-news")) return undefined;

  const courseName = moodleCourseName(document);
  if (!courseName) {
    return {
      updates: [],
      warnings: ["This announcements page does not show its course's name."],
      listFound: false,
    };
  }
  const course = courseFields(courseName);
  const updates: CourseUpdatePost[] = [];
  const seen = new Set<string>();
  for (const row of document.querySelectorAll("tr[data-region='discussion-list-item']")) {
    const externalId = row.getAttribute("data-discussionid") ?? undefined;
    if (externalId && seen.has(externalId)) continue;
    if (externalId) seen.add(externalId);
    const link = row.querySelector("th.topic a[href*='/mod/forum/discuss.php']");
    const seconds = Number(row.querySelector("td.author time")?.getAttribute("data-timestamp"));
    updates.push(
      post({
        course,
        title: link?.getAttribute("title")?.trim() || text(link) || undefined,
        url: ownPageLink(link?.getAttribute("href"), url, ["d"]),
        externalId,
        postedAt: seconds > 0 ? new Date(seconds * 1000) : undefined,
      }),
    );
  }

  const warnings: string[] = [];
  if (document.querySelector(".pagination a")) {
    warnings.push("This list has more pages. Open the next page and sync it for the rest.");
  }
  return { updates, warnings, listFound: true };
}

/** How many of a Sakai site's announcements, and from how many days back, its address asks for. */
const SAKAI_QUERY = "n=50&d=60";

/** A Sakai time: EntityBroker writes a `java.util.Date` as Unix milliseconds. */
function sakaiDate(value: unknown): Date | undefined {
  if (typeof value === "number" && Number.isFinite(value) && value > 0) return new Date(value);
  return isoDate(value);
}

/**
 * Sakai. Sources, from sakaiproject/sakai (master): `AnnouncementEntityProviderImpl` registers
 * the `announcement` entity with the custom action `site` (`/direct/announcement/site/<siteId>`,
 * `n` the most to list, `d` the days back, defaulting to 3 and 10), which checks the signed-in
 * user may read the site's announcements and returns `DecoratedAnnouncement`s: `title`, `body`
 * (the message's HTML), `createdOn` (a `Date`), `siteId`, `siteTitle`, `channel` and
 * `announcementId`, packed as `id` "<siteId>:<channel>:<announcementId>". EntityBroker's
 * `EntityEncodingManager` wraps a list as `{"entityPrefix": "announcement",
 * "announcement_collection": [...]}`. The entity has no address of its own, so a post has no `url`.
 */
function readSakaiAnnouncements(page: PageParserInput): CourseUpdatesRead | undefined {
  const { url, document } = page;
  const siteId = url.pathname.match(/^\/direct\/announcement\/site\/([^/]+?)\.json$/)?.[1];
  if (!siteId) return undefined;
  const { value, error } = jsonBody(document);
  const items = isRecord(value) ? value.announcement_collection : undefined;
  if (error || !Array.isArray(items)) {
    return {
      updates: [],
      warnings: [error ?? "The page is not a list of announcements."],
      listFound: false,
    };
  }
  const updates: CourseUpdatePost[] = [];
  for (const item of items) {
    if (!isRecord(item)) continue;
    const courseName = str(item.siteTitle) ?? "Sakai site";
    const body = str(item.body);
    updates.push(
      post({
        course: courseFields(courseName),
        title: str(item.title),
        externalId: str(item.announcementId) ?? str(item.id),
        postedAt: sakaiDate(item.createdOn),
        body: body ? htmlText(document, body) : undefined,
      }),
    );
  }
  return { updates, warnings: [], listFound: true };
}

/** A Sakai site's Announcements tool page, read instead through the site's announcement list. */
function sakaiAnnouncementsHint(page: PageParserInput): CourseUpdatesRead | undefined {
  const siteId = page.url.pathname.match(/^\/portal\/site\/([^/]+)\/(?:tool|page)\//)?.[1];
  if (!siteId || !/\bannouncements\b/i.test(page.document.title)) return undefined;
  const api = `${page.url.origin}/direct/announcement/site/${siteId}.json?${SAKAI_QUERY}`;
  return {
    updates: [],
    warnings: [`Open ${api} and call sync_assignments_page on it to read these announcements.`],
    listFound: false,
  };
}

/**
 * Reads the announcements of a loaded page: the Canvas, Brightspace and Sakai JSON a signed-in
 * browser shows for their documented addresses, and Moodle's news forum page. Undefined when the
 * page is not one of those for this platform. Blackboard, Schoology and Google Classroom have none:
 * their announcement APIs need an OAuth token (OAuth 1.0 for Schoology) that a signed-in browser
 * tab does not send, and none publishes its pages' markup, so a reader would be a guess.
 */
export function readCourseUpdatesPage(
  page: PageParserInput,
  platform: AssignmentPlatformId,
): CourseUpdatesRead | undefined {
  if (platform === "canvas") return readCanvas(page) ?? announcementsPageHint(page.url);
  if (platform === "brightspace") return readBrightspace(page) ?? announcementsPageHint(page.url);
  if (platform === "moodle") return readMoodle(page);
  if (platform === "sakai") return readSakaiAnnouncements(page) ?? sakaiAnnouncementsHint(page);
  return undefined;
}

/** A D2L Learning Environment API version Brightspace still serves. */
const BRIGHTSPACE_LE_VERSION = "1.74";

/**
 * The announcements page of a Canvas or Brightspace course, whose markup is not public: where the
 * same posts are read as documented JSON instead.
 */
function announcementsPageHint(url: URL): CourseUpdatesRead | undefined {
  const canvas = url.pathname.match(/^\/courses\/(\d+)\/announcements\/?$/)?.[1];
  const ou = url.searchParams.get("ou");
  const api = canvas
    ? `${url.origin}/api/v1/announcements?context_codes[]=course_${canvas}&per_page=50`
    : url.pathname === "/d2l/lms/news/main.d2l" && ou && /^\d+$/.test(ou)
      ? `${url.origin}/d2l/api/le/${BRIGHTSPACE_LE_VERSION}/${ou}/news/`
      : undefined;
  if (!api) return undefined;
  return {
    updates: [],
    warnings: [`Open ${api} and call sync_assignments_page on it to read these announcements.`],
    listFound: false,
  };
}
