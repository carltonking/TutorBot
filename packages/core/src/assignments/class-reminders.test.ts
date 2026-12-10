import { describe, expect, it } from "vitest";
import {
  inQuietHours,
  missedRemindersText,
  quietHoursEnd,
  reminderSchedule,
  reminderStillTimely,
  reminderText,
} from "./class-reminders.js";

const ZONE = "America/New_York";
const NOW = new Date("2026-12-07T15:00:00.000Z"); // Mon, Dec 7, 10:00 AM in New York

describe("reminderSchedule", () => {
  it("reminds the day before and three hours before, in the student's zone", () => {
    const dueAt = new Date("2026-12-11T19:00:00.000Z"); // Fri 2:00 PM
    expect(reminderSchedule(dueAt, NOW, ZONE)).toEqual([
      { lead: "1d", at: new Date("2026-12-10T19:00:00.000Z") },
      { lead: "3h", at: new Date("2026-12-11T16:00:00.000Z") },
    ]);
  });

  it("moves a reminder that would land overnight to 9 PM the evening before", () => {
    const dueAt = new Date("2026-12-11T14:00:00.000Z"); // Fri 9:00 AM; 3 hours before is 6:00 AM
    expect(reminderSchedule(dueAt, NOW, ZONE)).toEqual([
      { lead: "1d", at: new Date("2026-12-10T14:00:00.000Z") },
      { lead: "3h", at: new Date("2026-12-11T02:00:00.000Z") }, // Thu 9:00 PM
    ]);
    const midnight = new Date("2026-12-12T04:59:00.000Z"); // Fri 11:59 PM; the day before is quiet
    expect(reminderSchedule(midnight, NOW, ZONE)[0]).toEqual({
      lead: "1d",
      at: new Date("2026-12-11T02:00:00.000Z"),
    });
  });

  it("leaves out reminders whose time has passed", () => {
    const soon = new Date("2026-12-07T20:00:00.000Z"); // today 3:00 PM
    expect(reminderSchedule(soon, NOW, ZONE)).toEqual([
      { lead: "3h", at: new Date("2026-12-07T17:00:00.000Z") },
    ]);
  });
});

describe("reminderStillTimely", () => {
  it("keeps a late reminder as itself while half its lead is left", () => {
    const due = new Date("2026-12-10T04:59:00.000Z");
    expect(reminderStillTimely("1d", due, new Date("2026-12-09T08:00:00.000Z"))).toBe(true);
    expect(reminderStillTimely("1d", due, new Date("2026-12-09T20:00:00.000Z"))).toBe(false);
    expect(reminderStillTimely("3h", due, new Date("2026-12-10T03:45:00.000Z"))).toBe(false);
  });
});

describe("quiet hours", () => {
  it("run overnight and end at 8 AM", () => {
    expect(inQuietHours(new Date("2026-12-08T04:00:00.000Z"), ZONE)).toBe(true); // 11 PM
    expect(inQuietHours(new Date("2026-12-07T15:00:00.000Z"), ZONE)).toBe(false); // 10 AM
    expect(quietHoursEnd(new Date("2026-12-08T04:00:00.000Z"), ZONE)).toEqual(
      new Date("2026-12-08T13:00:00.000Z"),
    );
    expect(quietHoursEnd(new Date("2026-12-08T07:30:00.000Z"), ZONE)).toEqual(
      new Date("2026-12-08T13:00:00.000Z"),
    );
  });
});

describe("reminderText", () => {
  const work = { title: "Problem Set 5", url: "https://lms.example.edu/ps5" };

  it("says today or tomorrow, else the day", () => {
    const at = (iso: string) =>
      reminderText({ ...work, dueAt: new Date(iso) }, "Calculus II", NOW, ZONE);
    expect(at("2026-12-07T22:00:00.000Z")).toBe(
      "Reminder: [Problem Set 5](https://lms.example.edu/ps5) for Calculus II is due today at 5:00 PM.",
    );
    expect(at("2026-12-09T04:59:00.000Z")).toBe(
      "Reminder: [Problem Set 5](https://lms.example.edu/ps5) for Calculus II is due tomorrow at 11:59 PM.",
    );
    expect(at("2026-12-10T14:00:00.000Z")).toBe(
      "Reminder: [Problem Set 5](https://lms.example.edu/ps5) for Calculus II is due on Thu, Dec 10 at 9:00 AM.",
    );
  });
});

describe("missedRemindersText", () => {
  it("catches up in one message: work still ahead, and work whose time passed, soonest first", () => {
    const text = missedRemindersText(
      [
        {
          title: "Lab 4",
          url: null,
          dueAt: new Date("2026-12-07T22:00:00.000Z"),
          courseName: "Physics",
        },
        {
          title: "PS 6",
          url: null,
          dueAt: new Date("2026-12-07T04:59:00.000Z"),
          courseName: "Calculus II",
        },
      ],
      NOW,
      ZONE,
    );
    expect(text).toBe(
      [
        "Missed reminders:",
        "- PS 6 for Calculus II was due Sun, Dec 6, 11:59 PM.",
        "- Lab 4 for Physics is due today at 5:00 PM.",
      ].join("\n"),
    );
  });
});
