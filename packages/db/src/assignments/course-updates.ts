import { createHash } from "node:crypto";
import type { AssignmentPlatformId, CourseUpdateKind } from "@rakazo/contracts";
import { assignmentCourseKey, assignmentCourseNameKey } from "@rakazo/core";
import type { PrismaClient } from "../database/client.js";
import type { AssignmentOwner } from "./assignments.js";

/** An announcement, material, syllabus or instructor message as a sync read it. */
export interface CourseUpdateReading {
  platform: AssignmentPlatformId;
  courseName: string;
  courseCode?: string;
  kind: CourseUpdateKind;
  title: string;
  /** Its own page, already checked to be on the platform's host. */
  url?: string;
  /** The platform's own id for it, when the page shows one. */
  externalId?: string;
  postedAt?: Date;
  /** When the page says it was last edited, so an edit reads as a change. */
  editedAt?: Date;
  /** The post's text as a reader found it, only to tell an edit when the page gives no edit date. */
  body?: string;
}

type CourseUpdateDb = Pick<PrismaClient, "assignmentCourse" | "courseUpdate">;

/** What makes a save idempotent, like an assignment's: its id, else its page, else its title. */
export function courseUpdateSourceKey(reading: CourseUpdateReading): string {
  if (reading.externalId) return `id:${reading.externalId}`;
  if (reading.url) return `url:${reading.url}`;
  return `title:${reading.kind}:${reading.title.trim().toLowerCase()}`;
}

/**
 * A digest of the version the page shows: by when it says it was edited, else by its text when a
 * reader read it; else none.
 */
function fingerprint(reading: CourseUpdateReading): string | null {
  const version = reading.editedAt?.toISOString() ?? reading.body;
  if (!version) return null;
  return createHash("sha256").update(`${reading.title}\n${version}`).digest("hex").slice(0, 32);
}

/** The student's course the reading names, by code or by name; undefined when none is saved. */
export async function savedCourse(
  db: Pick<PrismaClient, "assignmentCourse">,
  owner: AssignmentOwner,
  reading: Pick<CourseUpdateReading, "courseName" | "courseCode">,
): Promise<string | undefined> {
  const keys = [
    ...new Set([assignmentCourseKey(reading), assignmentCourseNameKey(reading.courseName)]),
  ];
  const courses = await db.assignmentCourse.findMany({
    where: owner,
    select: { id: true, key: true, name: true },
  });
  const nameKey = assignmentCourseNameKey(reading.courseName);
  return (
    courses.find((course) => keys.includes(course.key)) ??
    courses.find((course) => assignmentCourseNameKey(course.name) === nameKey)
  )?.id;
}

/**
 * Saves what a course posted besides assignments, for its class updates. A post is attached only
 * to a course the dashboard already has; one naming no saved course is returned by its title.
 * Saving the same post again changes only what the page shows; what the student was told stays.
 */
export async function saveCourseUpdateReadings(
  db: CourseUpdateDb,
  owner: AssignmentOwner,
  readings: readonly CourseUpdateReading[],
  now: Date = new Date(),
): Promise<{ saved: number; unknownCourses: string[] }> {
  let saved = 0;
  const unknownCourses = new Set<string>();
  for (const reading of readings) {
    const courseId = await savedCourse(db, owner, reading);
    if (!courseId) {
      unknownCourses.add(reading.courseName);
      continue;
    }
    const version = fingerprint(reading);
    const shown = {
      courseId,
      kind: reading.kind,
      title: reading.title,
      url: reading.url ?? null,
      ...(reading.postedAt ? { postedAt: reading.postedAt } : {}),
      lastSeenAt: now,
    };
    // A post the bot saved by its link keeps that row once a reader finds it by its id too.
    const sourceKey =
      reading.externalId && reading.url
        ? (
            (await db.courseUpdate.findFirst({
              where: { ...owner, platform: reading.platform, sourceKey: `url:${reading.url}` },
              select: { sourceKey: true },
            })) ?? { sourceKey: courseUpdateSourceKey(reading) }
          ).sourceKey
        : courseUpdateSourceKey(reading);
    await db.courseUpdate.upsert({
      where: {
        spaceId_userId_platform_sourceKey: { ...owner, platform: reading.platform, sourceKey },
      },
      create: {
        ...owner,
        platform: reading.platform,
        sourceKey,
        firstSeenAt: now,
        fingerprint: version,
        ...shown,
      },
      // A save that can't tell the version (the bot's, with no edit date) keeps the one known.
      update: { ...shown, ...(version ? { fingerprint: version } : {}) },
    });
    saved++;
  }
  return { saved, unknownCourses: [...unknownCourses] };
}
