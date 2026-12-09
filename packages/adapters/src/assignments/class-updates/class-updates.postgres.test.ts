import { randomUUID } from "node:crypto";
import type { BackgroundJob, JobTransaction } from "@rakazo/adapter-kit";
import { classUpdatesJobKey } from "@rakazo/adapter-kit";
import { COLLEGE_COUNSELOR_SPAWN_KEY } from "@rakazo/contracts";
import type { AssignmentReading } from "@rakazo/core";
import { COURSE_TUTOR_BRIEF_HEADING, COURSE_TUTOR_INSTRUCTIONS } from "@rakazo/core";
import type { PrismaClient } from "@rakazo/db";
import {
  createDb,
  createThreadEvents,
  runAsSystem,
  runAsTenant,
  saveAssignmentReadings,
} from "@rakazo/db";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { loadClassNote } from "./class-note.js";
import { sendAssignmentReminder } from "./class-reminders.js";
import { announceClassUpdates } from "./class-updates.js";

const postgres =
  process.env.VERIFY_DATABASE === "1" && process.env.DATABASE_URL ? describe : describe.skip;

const MONDAY_10AM = new Date("2026-12-07T15:00:00.000Z"); // in New York
const FRIDAY_2PM = "2026-12-11T19:00:00.000Z";

postgres("class updates (PostgreSQL)", () => {
  const id = `class-updates-${randomUUID()}`;
  const organizationId = `${id}-org`;
  let prisma: PrismaClient;
  let close: () => Promise<void>;
  let count = 0;
  const system = <T>(fn: () => Promise<T>) => runAsSystem("test fixture", fn);

  beforeAll(async () => {
    const db = createDb(process.env.DATABASE_URL!);
    prisma = db.prisma;
    close = async () => {
      await system(async () => {
        await prisma.organization.deleteMany({ where: { id: organizationId } });
        await prisma.user.deleteMany({ where: { id: { startsWith: id } } });
      });
      await prisma.$disconnect();
      await db.pool.end();
    };
    await system(() =>
      prisma.organization.create({
        data: { id: organizationId, name: "School", slug: id, createdAt: new Date() },
      }),
    );
  });

  afterAll(async () => close?.());

  /** A student alone in a new Space with their Counselor, and the fakes a class update uses. */
  async function student(options: { classmates?: number } = {}) {
    const n = ++count;
    const spaceId = `${id}-space-${n}`;
    const userIds = Array.from(
      { length: 1 + (options.classmates ?? 0) },
      (_, i) => `${id}-u${n}-${i}`,
    );
    const userId = userIds[0]!;
    const owner = { spaceId, userId };
    const counselor = await system(async () => {
      await prisma.space.create({ data: { id: spaceId, organizationId, name: "Classes" } });
      for (const member of userIds) {
        await prisma.user.create({
          data: {
            id: member,
            name: "Student",
            email: `${member}@example.test`,
            timezone: "America/New_York",
          },
        });
        await prisma.member.create({
          data: {
            id: `${member}-m`,
            organizationId,
            userId: member,
            role: "member",
            createdAt: new Date(),
          },
        });
        await prisma.spaceMember.create({
          data: {
            id: `${member}-sm`,
            spaceId,
            organizationId,
            userId: member,
            createdAt: new Date(),
          },
        });
      }
      return prisma.bot.create({
        data: {
          spaceId,
          userId,
          name: "Counselor",
          color: "ink",
          spawnKey: COLLEGE_COUNSELOR_SPAWN_KEY,
          thread: { create: { spaceId, userId } },
        },
        include: { thread: true },
      });
    });
    const enqueued: BackgroundJob[] = [];
    const cancelled: string[] = [];
    const jobs = {
      enqueue: vi.fn(async (job: BackgroundJob) => void enqueued.push(job)),
      enqueueIn: vi.fn(async (_tx: JobTransaction, job: BackgroundJob) => void enqueued.push(job)),
      enqueueManyIn: vi.fn(async (_tx: JobTransaction, many: readonly BackgroundJob[]) => {
        enqueued.push(...many);
      }),
      cancelIn: vi.fn(async (_tx: JobTransaction, key: string) => void cancelled.push(key)),
      cancel: vi.fn(),
      close: vi.fn(),
    };
    const events = {
      ...createThreadEvents(prisma),
      publishChatAlert: vi.fn(async () => undefined),
    };
    let now = MONDAY_10AM;
    const deps = { prisma, jobs, events, now: () => now };
    return {
      owner,
      counselor,
      enqueued,
      cancelled,
      events,
      setNow: (at: Date) => {
        now = at;
      },
      announce: () => runAsTenant(owner, () => announceClassUpdates(deps, owner)),
      remind: (payload: { assignmentId: string; lead: string; dueAt: string }) =>
        runAsTenant(owner, () => sendAssignmentReminder(deps, owner, payload)),
      sync: (readings: AssignmentReading[]) =>
        runAsTenant(owner, () => saveAssignmentReadings(prisma, owner, readings)),
      tutor: (name: string, brief: string) =>
        system(() =>
          prisma.bot.create({
            data: {
              spaceId,
              userId,
              name,
              color: "ink",
              instructions: `${COURSE_TUTOR_INSTRUCTIONS}\n${COURSE_TUTOR_BRIEF_HEADING}\n${brief}`,
              thread: { create: { spaceId, userId } },
            },
            include: { thread: true },
          }),
        ),
      texts: (threadId: string) =>
        system(async () =>
          (await prisma.message.findMany({ where: { threadId }, orderBy: { seq: "asc" } })).map(
            (message) => (message.blocks as { text?: string }[])[0]?.text,
          ),
        ),
      assignmentId: (title: string) =>
        system(
          async () => (await prisma.assignment.findFirstOrThrow({ where: { ...owner, title } })).id,
        ),
    };
  }

  const reading = (fields: Partial<AssignmentReading> = {}): AssignmentReading => ({
    platform: "gradescope",
    externalId: "ps5",
    courseName: "Calculus II",
    courseCode: "MATH-UA 122",
    title: "Problem Set 5",
    dueAt: FRIDAY_2PM,
    status: "not_started",
    ...fields,
  });
  const calcBrief = "Tutor for MATH-UA 122 Calculus II (Fall).";

  it("sums up a course's first sync in one message from its tutor, once", async () => {
    const s = await student();
    const tutor = await s.tutor("Calculus Tutor", calcBrief);
    await s.sync([reading(), reading({ externalId: "q3", title: "Quiz 3", dueAt: undefined })]);
    await s.announce();
    await s.announce();
    expect(await s.texts(tutor.thread!.id)).toEqual([
      "Now tracking 2 assignments in Calculus II. Next due: Problem Set 5, Fri, Dec 11, 2:00 PM.",
    ]);
    const course = await system(() => prisma.assignmentCourse.findFirstOrThrow({ where: s.owner }));
    expect(course.tutorBotId).toBe(tutor.id);
    // The student hears of it: the chat is unread and an alert goes out through the usual path.
    const read = await system(() =>
      prisma.threadRead.findFirst({
        where: { threadId: tutor.thread!.id, userId: s.owner.userId },
      }),
    );
    expect(read?.unread).toBe(true);
    expect(s.events.publishChatAlert).toHaveBeenCalledTimes(1);
  });

  it("batches what a later sync changed into one update, posted once however often it runs", async () => {
    const s = await student();
    const tutor = await s.tutor("Calculus Tutor", calcBrief);
    await s.sync([reading(), reading({ externalId: "mid", title: "Midterm", dueAt: undefined })]);
    await s.announce();
    await s.sync([
      reading({ dueAt: "2026-12-14T19:00:00.000Z" }),
      reading({
        externalId: "mid",
        title: "Midterm",
        dueAt: undefined,
        status: "graded",
        score: 86,
        points: 100,
      }),
      reading({ externalId: "lab", title: "Lab 2", dueAt: "2026-12-10T19:00:00.000Z" }),
    ]);
    // A retried job and the sync's own update both run.
    await Promise.all([s.announce(), s.announce()]);
    await s.announce();
    const texts = await s.texts(tutor.thread!.id);
    expect(texts).toHaveLength(2);
    expect(texts[1]).toBe(
      [
        "Updates in Calculus II:",
        "- Due date moved: Problem Set 5, now due Mon, Dec 14, 2:00 PM",
        "- New: Lab 2, due Thu, Dec 10, 2:00 PM",
        "- Graded: Midterm, 86/100",
      ].join("\n"),
    );
  });

  it("reports classes no tutor manages in one Counselor message", async () => {
    const s = await student();
    await s.sync([
      reading(),
      reading({
        externalId: "c1",
        courseName: "Introduction to Cosmology",
        courseCode: undefined,
        title: "Reading 1",
      }),
    ]);
    await s.announce();
    const texts = await s.texts(s.counselor.thread!.id);
    expect(texts).toHaveLength(1);
    expect(texts[0]).toMatch(
      /^Class updates:\n\n\*\*Calculus II\*\*\n- Now tracking 1 assignment\./,
    );
    expect(texts[0]).toContain("**Introduction to Cosmology**");
  });

  it("stays silent with class updates off, and does not catch up when they are turned back on", async () => {
    const s = await student();
    const tutor = await s.tutor("Calculus Tutor", calcBrief);
    await s.sync([reading()]);
    await s.announce();
    await system(() =>
      prisma.bot.update({ where: { id: tutor.id }, data: { classUpdates: false } }),
    );
    await s.sync([reading({ status: "missing" })]);
    await s.announce();
    await system(() =>
      prisma.bot.update({ where: { id: tutor.id }, data: { classUpdates: true } }),
    );
    await s.announce();
    expect(await s.texts(tutor.thread!.id)).toHaveLength(1);
    expect(await s.texts(s.counselor.thread!.id)).toEqual([]);
  });

  it("posts nothing in a Space other members can read", async () => {
    const s = await student({ classmates: 1 });
    const tutor = await s.tutor("Calculus Tutor", calcBrief);
    await s.sync([reading()]);
    await s.announce();
    expect(await s.texts(tutor.thread!.id)).toEqual([]);
  });

  it("holds an overnight update until the morning", async () => {
    const s = await student();
    const tutor = await s.tutor("Calculus Tutor", calcBrief);
    await s.sync([reading()]);
    s.setNow(new Date("2026-12-08T07:00:00.000Z")); // 2 AM
    await s.announce();
    expect(await s.texts(tutor.thread!.id)).toEqual([]);
    expect(s.enqueued).toContainEqual(
      expect.objectContaining({
        replaceKey: classUpdatesJobKey(s.owner),
        availableAt: new Date("2026-12-08T13:00:00.000Z"),
      }),
    );
  });

  it("queues reminders for open work, moves them with its due date and drops them once submitted", async () => {
    const s = await student();
    await s.sync([reading()]);
    await s.announce();
    const assignmentId = await s.assignmentId("Problem Set 5");
    const reminders = () =>
      s.enqueued
        .filter((job) => job.name === "assignments.reminder")
        .map((job) => [job.replaceKey, job.availableAt?.toISOString()]);
    expect(reminders()).toEqual([
      [`assignments.reminder:${assignmentId}:1d`, "2026-12-10T19:00:00.000Z"],
      [`assignments.reminder:${assignmentId}:3h`, "2026-12-11T16:00:00.000Z"],
    ]);
    s.enqueued.length = 0;
    await s.announce();
    expect(reminders()).toEqual([]);
    await s.sync([reading({ dueAt: "2026-12-14T19:00:00.000Z" })]);
    await s.announce();
    expect(reminders()).toEqual([
      [`assignments.reminder:${assignmentId}:1d`, "2026-12-13T19:00:00.000Z"],
      [`assignments.reminder:${assignmentId}:3h`, "2026-12-14T16:00:00.000Z"],
    ]);
    await s.sync([reading({ dueAt: "2026-12-14T19:00:00.000Z", status: "submitted" })]);
    await s.announce();
    expect(s.cancelled).toEqual(
      expect.arrayContaining([
        `assignments.reminder:${assignmentId}:1d`,
        `assignments.reminder:${assignmentId}:3h`,
      ]),
    );
  });

  it("gives a tutor made after the sync its class's open work and changes for its turn", async () => {
    const s = await student();
    await s.sync([reading()]);
    await s.announce();
    await s.sync([reading({ status: "missing" })]);
    await s.announce();
    const tutor = await s.tutor("Calculus Tutor", calcBrief);
    const note = await runAsTenant(s.owner, () =>
      loadClassNote(prisma, s.owner, tutor, "America/New_York", MONDAY_10AM),
    );
    expect(note).toContain("You manage Calculus II (MATH-UA 122) for the learner.");
    expect(note).toContain("marked missing, Problem Set 5");
    expect(note).toContain("- Problem Set 5 (other): due Fri, Dec 11, 2:00 PM, missing");
    const other = await s.tutor(
      "Cosmology Tutor",
      "Tutor for PHYS-UA 15 Introduction to Cosmology.",
    );
    expect(
      await runAsTenant(s.owner, () =>
        loadClassNote(prisma, s.owner, other, "America/New_York", MONDAY_10AM),
      ),
    ).toBeUndefined();
  });

  it("sends a reminder once, and none for a moved date or finished work", async () => {
    const s = await student();
    const tutor = await s.tutor("Calculus Tutor", calcBrief);
    await s.sync([reading()]);
    await s.announce();
    const assignmentId = await s.assignmentId("Problem Set 5");
    s.setNow(new Date("2026-12-10T19:00:00.000Z"));
    const dayBefore = { assignmentId, lead: "1d", dueAt: FRIDAY_2PM };
    await s.remind(dayBefore);
    await s.remind(dayBefore);
    await s.remind({ ...dayBefore, dueAt: "2026-12-12T19:00:00.000Z" });
    await system(() =>
      prisma.assignment.update({ where: { id: assignmentId }, data: { done: true } }),
    );
    await s.remind({ ...dayBefore, lead: "3h" });
    expect((await s.texts(tutor.thread!.id)).slice(1)).toEqual([
      "Reminder: Problem Set 5 for Calculus II is due tomorrow at 2:00 PM.",
    ]);
  });
});
