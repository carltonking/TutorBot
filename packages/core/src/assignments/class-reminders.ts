import { DAY_MS, instantOfWallTime, validTimezoneOrUtc } from "../primitives/time.js";
import type { ClassAssignment } from "./class-updates.js";
import {
  assignmentLink,
  cappedLines,
  classClockTime,
  classDay,
  classDaysAhead,
  classTime,
  classWallClock,
  markdownText,
} from "./class-updates.js";

const HOUR_MS = 3_600_000;

/** How long before work is due its reminders go out: the day before, and a few hours before. */
export const REMINDER_LEADS = [
  { key: "1d", ms: DAY_MS },
  { key: "3h", ms: 3 * HOUR_MS },
] as const;
export type ReminderLead = (typeof REMINDER_LEADS)[number]["key"];

/** Overnight in the student's zone, when nothing a tutor sends on its own goes out. */
export const QUIET_HOURS = { start: 22, end: 8 } as const;
/** Where a reminder that would land overnight goes instead: the evening before. */
const QUIET_EVENING_HOUR = 21;

export function isReminderLead(value: string): value is ReminderLead {
  return REMINDER_LEADS.some((lead) => lead.key === value);
}

/**
 * A reminder that runs late (the app was asleep or quit) still goes out as itself while at least
 * half its lead is left before the work is due; only one later than that joins the catch-up.
 */
export function reminderStillTimely(lead: ReminderLead, dueAt: Date, now: Date): boolean {
  const ms = REMINDER_LEADS.find((entry) => entry.key === lead)?.ms ?? 0;
  return dueAt.getTime() - now.getTime() > ms / 2;
}

export function inQuietHours(at: Date, zone: string): boolean {
  const hour = classWallClock(at, zone).getUTCHours();
  return hour >= QUIET_HOURS.start || hour < QUIET_HOURS.end;
}

/** The instant the zone's wall clock reads `hour`:00 on the local day `dayOffset` from `at`'s. */
function localHour(at: Date, zone: string, dayOffset: number, hour: number): Date {
  const wall = classWallClock(at, zone).getTime();
  const day = Math.floor(wall / DAY_MS) + dayOffset;
  return new Date(instantOfWallTime(day * DAY_MS + hour * HOUR_MS, validTimezoneOrUtc(zone)));
}

/** When the quiet hours `at` falls in end. */
export function quietHoursEnd(at: Date, zone: string): Date {
  const hour = classWallClock(at, zone).getUTCHours();
  return localHour(at, zone, hour >= QUIET_HOURS.start ? 1 : 0, QUIET_HOURS.end);
}

/** A time in quiet hours moved to the evening before them; any other time as it is. */
function outsideQuietHours(at: Date, zone: string): Date {
  if (!inQuietHours(at, zone)) return at;
  const hour = classWallClock(at, zone).getUTCHours();
  return localHour(at, zone, hour >= QUIET_HOURS.start ? 0 : -1, QUIET_EVENING_HOUR);
}

/**
 * When each reminder for work due at `dueAt` goes out, in the student's zone. One that would land
 * in quiet hours goes the evening before, and one already past is left out.
 */
export function reminderSchedule(
  dueAt: Date,
  now: Date,
  zone: string,
): { lead: ReminderLead; at: Date }[] {
  return REMINDER_LEADS.flatMap(({ key, ms }) => {
    const at = outsideQuietHours(new Date(dueAt.getTime() - ms), zone);
    return at > now && at < dueAt ? [{ lead: key, at }] : [];
  });
}

function dueWhen(dueAt: Date, now: Date, zone: string): string {
  const time = classClockTime(dueAt, zone);
  const days = classDaysAhead(dueAt, now, zone);
  if (days === 0) return `today at ${time}`;
  if (days === 1) return `tomorrow at ${time}`;
  return `on ${classDay(dueAt, zone)} at ${time}`;
}

/** The reminder a tutor posts before work is due. */
export function reminderText(
  assignment: Pick<ClassAssignment, "title" | "url"> & { dueAt: Date },
  courseName: string,
  now: Date,
  zone: string,
): string {
  return `Reminder: ${assignmentLink(assignment)} for ${markdownText(courseName)} is due ${dueWhen(assignment.dueAt, now, zone)}.`;
}

/** Reminders that could not go out on time, such as while the app was closed, as one message. */
export function missedRemindersText(
  items: readonly (Pick<ClassAssignment, "title" | "url"> & { dueAt: Date; courseName?: string })[],
  now: Date,
  zone: string,
): string {
  const lines = [...items]
    .sort((a, b) => a.dueAt.getTime() - b.dueAt.getTime())
    .map((item) => {
      const title = item.courseName
        ? `${assignmentLink(item)} for ${markdownText(item.courseName)}`
        : assignmentLink(item);
      return item.dueAt <= now
        ? `${title} was due ${classTime(item.dueAt, zone)}.`
        : `${title} is due ${dueWhen(item.dueAt, now, zone)}.`;
    });
  return ["Missed reminders:", ...cappedLines(lines)].join("\n");
}
