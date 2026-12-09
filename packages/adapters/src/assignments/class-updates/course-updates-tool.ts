import { COURSE_UPDATE_KINDS } from "@rakazo/contracts";
import { cleanAssignmentLink, courseCodeIn, platformForPage } from "@rakazo/core";
import type { CourseUpdateReading } from "@rakazo/db";
import { saveCourseUpdateReadings } from "@rakazo/db";
import { z } from "zod";
import { loadSchoolSites } from "../assignment-sync.js";
import type { AssignmentSyncRun, AssignmentToolDeps } from "../assignment-tools.js";
import { NOT_A_SCHOOL_SITE } from "../assignment-tools.js";

/** One post as a bot sends it in save_course_updates. */
const PostSchema = z.object({
  course: z.string().trim().min(1).max(200),
  course_code: z.string().trim().min(1).max(40).optional(),
  kind: z.enum(COURSE_UPDATE_KINDS),
  title: z.string().trim().min(1).max(300),
  url: z.string().trim().min(1).max(2048).optional(),
  posted_at: z.string().datetime({ offset: true }).optional(),
  edited_at: z.string().datetime({ offset: true }).optional(),
});

type Sites = Parameters<typeof platformForPage>[1];

/**
 * save_course_updates: announcements, materials, the syllabus and instructor messages the bot
 * read, for class updates. Like save_assignments, each is checked against the page's own site, or
 * without a page address against the site its own link is on; a link elsewhere is turned away by
 * itself. Posts are attached only to courses already on the dashboard. They count toward no
 * site's coverage: they are not an assignment list.
 */
export async function saveCourseUpdatesFromPage(
  deps: AssignmentToolDeps & { prisma: Parameters<typeof saveCourseUpdateReadings>[0] },
  run: AssignmentSyncRun,
  page: { url: string } | undefined,
  items: readonly unknown[],
) {
  const sites: Sites = await loadSchoolSites(deps.prisma, run.owner);
  const pageSite = page ? platformForPage(page.url, sites) : undefined;
  if (page && !pageSite) return { error: NOT_A_SCHOOL_SITE };
  const readings: CourseUpdateReading[] = [];
  const rejected: string[] = [];
  items.forEach((raw, index) => {
    const parsed = PostSchema.safeParse(raw);
    if (!parsed.success) {
      rejected.push(`Item ${index + 1}: ${parsed.error.issues[0]?.message ?? "invalid"}`);
      return;
    }
    const item = parsed.data;
    const site = pageSite ?? (item.url ? platformForPage(item.url, sites) : undefined);
    if (!site) {
      rejected.push(`Item ${index + 1}: its url must be its own page on a saved school site.`);
      return;
    }
    const link = item.url ? cleanAssignmentLink(item.url, site.host) : undefined;
    if (item.url && !link) {
      rejected.push(`"${item.title}": its url must be its own page on ${site.host}.`);
      return;
    }
    readings.push({
      platform: site.platform,
      courseName: item.course,
      courseCode: item.course_code ?? courseCodeIn(item.course),
      kind: item.kind,
      title: item.title,
      ...(link ? { url: link.url } : {}),
      ...(item.posted_at ? { postedAt: new Date(item.posted_at) } : {}),
      ...(item.edited_at ? { editedAt: new Date(item.edited_at) } : {}),
    });
  });
  const { saved, unknownCourses } = await saveCourseUpdateReadings(
    deps.prisma,
    run.owner,
    readings,
  );
  if (saved) await deps.classUpdates?.saved(run.owner);
  return {
    saved,
    ...(unknownCourses.length
      ? {
          rejected: [
            ...rejected,
            `Not on the dashboard yet, save the course's assignments first: ${unknownCourses.join(", ")}.`,
          ],
        }
      : rejected.length
        ? { rejected }
        : {}),
  };
}
