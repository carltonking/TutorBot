import { describe, expect, it, vi } from "vitest";
import { PAGE_BROWSER_TIMED_OUT } from "../../computers/screens/computer-screens.js";
import { readSlowPage } from "./run-tools-assignments.js";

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

  it("passes any other failure on without reading again", async () => {
    const read = vi.fn().mockResolvedValue({ error: "Page browser unavailable or interrupted" });
    expect(await readSlowPage(read)).toEqual({ error: "Page browser unavailable or interrupted" });
    expect(read).toHaveBeenCalledTimes(1);
  });
});
