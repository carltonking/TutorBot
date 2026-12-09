import { describe, expect, it, vi } from "vitest";
import { PAGE_BROWSER_TIMED_OUT } from "../../computers/screens/computer-screens.js";
import { readSlowPage, syncTimeZone } from "./run-tools-assignments.js";

describe("the zone a page's dates are read in", () => {
  it("is the routine's when the learner has set none", async () => {
    const prisma = {
      user: { findUnique: vi.fn().mockResolvedValue({ timezone: null }) },
      routine: { findUnique: vi.fn().mockResolvedValue({ timezone: "America/New_York" }) },
    };
    expect(
      await syncTimeZone(prisma as never, { userId: "student-1", routineId: "routine-1" }),
    ).toBe("America/New_York");
  });
});

const loaded = { url: "https://www.gradescope.com/courses/1", title: "Course", html: "<main/>" };

describe("reading the page a sync saves from", () => {
  it("reads a page that timed out once more, since it is still loading", async () => {
    const read = vi
      .fn()
      .mockResolvedValueOnce({ error: `${PAGE_BROWSER_TIMED_OUT}; the page may be busy.` })
      .mockResolvedValueOnce(loaded);
    expect(await readSlowPage(read)).toEqual(loaded);
    expect(read).toHaveBeenCalledTimes(2);
  });

  it("reads once more when a navigation hasn't settled or the document isn't loaded yet", async () => {
    for (const error of [
      "Navigation did not settle; inspect the screen before continuing",
      "The page is not loaded yet.",
    ]) {
      const read = vi.fn().mockResolvedValueOnce({ error }).mockResolvedValueOnce(loaded);
      expect(await readSlowPage(read)).toEqual(loaded);
    }
  });

  it("passes any other failure on without reading again", async () => {
    const read = vi.fn().mockResolvedValue({ error: "Page browser unavailable or interrupted" });
    expect(await readSlowPage(read)).toEqual({ error: "Page browser unavailable or interrupted" });
    expect(read).toHaveBeenCalledTimes(1);
  });
});
