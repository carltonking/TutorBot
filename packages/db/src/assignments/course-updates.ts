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
}

type CourseUpdateDb = Pick<PrismaClient, "assignmentCourse" | "courseUpdate">;

/** What makes a save idempotent, like an assignment's: its id, else its page, else its title. */
export function courseUpdateSourceKey(reading: CourseUpdateReading): string {
  if (reading.externalId) return `id:${reading.externalId}`;
  if (reading.url) return `url:${reading.url}`;
  return `title:${reading.kind}:${reading.title.trim().toLowerCase()}`;
}

/** A digest of the version the page shows, when it says when it was edited; else none. */
function fingerprint(reading: CourseUpdateReading): string | null {
  if (!reading.editedAt) return null;
  return createHash("sha256")
    .update(`${reading.title}\n${reading.editedAt.toISOString()}`)
    .digest("hex")
    .slice(0, 32);
}

/** The student's course the reading names, by code or by name; undefined when none is saved. */
async function savedCourse(
  db: CourseUpdateDb,
  owner: AssignmentOwner,
  reading: CourseUpdateReading,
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
    const shown = {
      courseId,
      kind: reading.kind,
      title: reading.title,
      url: reading.url ?? null,
      ...(reading.postedAt ? { postedAt: reading.postedAt } : {}),
      fingerprint: fingerprint(reading),
      lastSeenAt: now,
    };
    await db.courseUpdate.upsert({
      where: {
        spaceId_userId_platform_sourceKey: {
          ...owner,
          platform: reading.platform,
          sourceKey: courseUpdateSourceKey(reading),
        },
      },
      create: {
        ...owner,
        platform: reading.platform,
        sourceKey: courseUpdateSourceKey(reading),
        firstSeenAt: now,
        ...shown,
      },
      update: shown,
    });
    saved++;
  }
  return { saved, unknownCourses: [...unknownCourses] };
}
