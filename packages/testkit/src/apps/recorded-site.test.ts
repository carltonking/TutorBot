import { describe, expect, it } from "vitest";
import { RecordedSite, recordedAddress } from "./recorded-site.js";

const site = () =>
  new RecordedSite({
    pages: {
      "https://school.example.test/": {
        html: '<html><head><title>Home</title></head><body><h1>Courses</h1><a href="/c/1?b=2&amp;a=1">Course one</a></body></html>',
      },
      "https://school.example.test/c/1?a=1&b=2": {
        html: "<html><body><p>Course one page</p></body></html>",
      },
    },
  });

describe("RecordedSite", () => {
  it("matches an address by its parts, whatever the query order or fragment", () => {
    expect(recordedAddress("https://school.example.test/c/1?b=2&a=1#top")).toBe(
      recordedAddress("https://school.example.test/c/1?a=1&b=2"),
    );
    expect(recordedAddress("not a url")).toBeUndefined();
  });

  it("serves a snapshot with the page's links, and the markup to the page reader", async () => {
    const browser = site();
    const page = await browser.navigate(undefined, { url: "https://school.example.test/" });
    expect(page.title).toBe("Home");
    expect(page.elements).toEqual([{ ref: "e1", role: "link", name: "Course one", tag: "a" }]);
    expect(page.tree).toContain("https://school.example.test/c/1?b=2&a=1");
    const html = await browser.pageHtml();
    expect(html).toMatchObject({ url: "https://school.example.test/" });
    expect("html" in html && html.html).toContain("Course one");
    expect(browser.state).toEqual({
      visited: ["https://school.example.test/"],
      read: ["https://school.example.test/"],
    });
  });

  it("opens a link when it is clicked, and answers an unknown page as not found", async () => {
    const browser = site();
    await browser.navigate(undefined, { url: "https://school.example.test/" });
    const clicked = await browser.act(undefined, { actions: [{ kind: "click", ref: "e1" }] });
    expect(clicked).toMatchObject({
      ok: true,
      completed: 1,
      url: "https://school.example.test/c/1?b=2&a=1",
    });
    expect(clicked.tree).toContain("Course one page");
    const missing = await browser.navigate(undefined, { url: "https://school.example.test/nope" });
    expect(missing.tree).toContain("404");
    const bad = await browser.act(undefined, { actions: [{ kind: "click", ref: "e9" }] });
    expect(bad).toMatchObject({ ok: false, completed: 0 });
  });

  it("has no page to read before one is opened", async () => {
    expect(await site().pageHtml()).toEqual({ error: "No page is open" });
  });

  it("refuses a recorded address that is not a URL", () => {
    expect(() => new RecordedSite({ pages: { nope: { html: "" } } })).toThrow();
  });
});
