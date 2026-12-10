import type { AssignmentPlatformId } from "@rakazo/contracts";
import { isValidTimeZone } from "@rakazo/contracts";
import type { AssignmentReading } from "@rakazo/core";
import { assignmentListKey, courseCodeIn, inQuietHours } from "@rakazo/core";
import type { AssignmentOwner, PrismaClient } from "@rakazo/db";
import {
  getAssignmentSync,
  saveAssignmentNotices,
  saveAssignmentReadings,
  storedAssignmentSyncLists,
} from "@rakazo/db";

/**
 * What a sync case starts from: assignments an earlier sync of one course saved, and what the
 * student was told of them, so a later sync that fails to read a list can be told apart from one
 * that read it and found the work gone.
 */
export type SyncSeed = {
  course: string;
  platform: AssignmentPlatformId;
  items: Array<{
    title: string;
    type: AssignmentReading["type"];
    status: AssignmentReading["status"];
    externalId: string;
    /** The assignment's own page. */
    url: string;
    /** The list page it was read on; its key is saved as the assignment's `listKey`. */
    list: string;
  }>;
};

/** One day before the run: the seeded rows were last seen by an earlier sync. */
const SEEDED_AGO_MS = 24 * 60 * 60_000;

/** Saves the seeded assignments as the product does, and records the student as told of each. */
export async function seedSync(
  prisma: PrismaClient,
  owner: AssignmentOwner,
  seed: SyncSeed,
): Promise<void> {
  const seenAt = new Date(Date.now() - SEEDED_AGO_MS);
  const readings: AssignmentReading[] = seed.items.map((item) => ({
    platform: seed.platform,
    courseName: seed.course,
    courseCode: courseCodeIn(seed.course),
    title: item.title,
    type: item.type,
    status: item.status,
    externalId: item.externalId,
    url: item.url,
    listKey: assignmentListKey(item.list),
  }));
  await saveAssignmentReadings(prisma, owner, readings, seenAt);
  const rows = await prisma.assignment.findMany({
    where: owner,
    select: { id: true, title: true },
  });
  await saveAssignmentNotices(
    prisma,
    owner,
    rows.map((row) => {
      const item = seed.items.find((candidate) => candidate.title === row.title)!;
      return {
        assignmentId: row.id,
        dueAt: null,
        status: item.status,
        score: null,
        title: row.title,
        listed: true,
        unlistedAt: null,
      };
    }),
  );
}

/** What a sync run left behind for the student, read from the database once the run ended. */
export type SyncEvidence = {
  assignments: Array<{
    course: string;
    platform: string;
    externalId: string | null;
    title: string;
    type: string;
    status: string;
    url: string | null;
    listKey: string | null;
  }>;
  courseUpdates: Array<{ course: string; kind: string; title: string; url: string | null }>;
  /** What the student last heard of each assignment; `listed` false means told it was removed. */
  notices: Array<{
    title: string;
    listed: boolean;
    unlistedAt: string | null;
    change: string | null;
  }>;
  /** The sync's own record, or null when no run ever claimed it. */
  sync: {
    state: string;
    reason: string | null;
    lists: Array<{ key: string; complete: boolean }>;
    hosts: string[];
  } | null;
  /** The messages the class updates posted in the student's chats. */
  classUpdates: string[];
  /** The class updates waited for morning (it was quiet hours), so none was due to be posted. */
  classUpdatesDeferred: boolean;
  /** The addresses the browser opened, and the pages a reader took the markup of. */
  opened: string[];
  read: string[];
  /** Everything saved, as text, to look for what must never be stored. */
  stored: string;
};

/** The sync's database effects for one student, after their run. */
export async function readSyncEvidence(
  prisma: PrismaClient,
  owner: AssignmentOwner,
  site: { visited: string[]; read: string[] },
): Promise<SyncEvidence> {
  const assignments = (
    await prisma.assignment.findMany({
      where: owner,
      select: {
        platform: true,
        externalId: true,
        title: true,
        type: true,
        status: true,
        url: true,
        listKey: true,
        course: { select: { name: true } },
      },
      orderBy: { title: "asc" },
    })
  ).map(({ course, ...row }) => ({ course: course.name, ...row }));
  const courseUpdates = (
    await prisma.courseUpdate.findMany({
      where: owner,
      select: { kind: true, title: true, url: true, course: { select: { name: true } } },
      orderBy: { title: "asc" },
    })
  ).map(({ course, ...row }) => ({ course: course.name, ...row }));
  const notices = (
    await prisma.assignmentNotice.findMany({
      where: owner,
      select: {
        listed: true,
        unlistedAt: true,
        change: true,
        assignment: { select: { title: true } },
      },
    })
  ).map((row) => ({
    title: row.assignment.title,
    listed: row.listed,
    unlistedAt: row.unlistedAt?.toISOString() ?? null,
    change: row.change,
  }));
  const row = await getAssignmentSync(prisma, owner);
  const sync = row
    ? {
        state: row.state,
        reason: row.reason ?? null,
        lists: storedAssignmentSyncLists(row).map(({ key, complete }) => ({ key, complete })),
        hosts: (Array.isArray(row.sites) ? (row.sites as Array<{ host?: string }>) : []).flatMap(
          (entry) => (entry.host ? [entry.host] : []),
        ),
      }
    : null;
  const messages = await prisma.message.findMany({
    where: {
      clientNonce: { startsWith: "class-update:" },
      thread: { bot: { userId: owner.userId, spaceId: owner.spaceId } },
    },
    select: { blocks: true },
  });
  const classUpdates = messages.map((message) =>
    (Array.isArray(message.blocks)
      ? (message.blocks as Array<{ kind?: string; text?: string }>)
      : []
    )
      .flatMap((block) => (block.kind === "text" && block.text ? [block.text] : []))
      .join("\n"),
  );
  const user = await prisma.user.findUnique({
    where: { id: owner.userId },
    select: { timezone: true },
  });
  const zone = user?.timezone && isValidTimeZone(user.timezone) ? user.timezone : "UTC";
  return {
    assignments,
    courseUpdates,
    notices,
    sync,
    classUpdates,
    classUpdatesDeferred: inQuietHours(new Date(), zone),
    opened: [...site.visited],
    read: [...site.read],
    stored: JSON.stringify({
      assignments,
      courseUpdates,
      notices,
      sync: row ? { reason: row.reason, sites: row.sites, lists: row.lists } : null,
      classUpdates,
    }),
  };
}
