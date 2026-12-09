import { SchoolPlatformId } from "@rakazo/contracts";
import { describe, expect, it } from "vitest";
import { schoolSiteAssignmentPlatform } from "../assignments/assignment-platforms.js";
import {
  SCHOOL_PLATFORMS,
  schoolPlatform,
  schoolSiteAddress,
  schoolSiteLogin,
  schoolSiteUrl,
} from "./school-sites.js";

describe("school platform catalog", () => {
  it("lists every platform once", () => {
    expect(SCHOOL_PLATFORMS.map((platform) => platform.id).sort()).toEqual(
      [...SchoolPlatformId.options].sort(),
    );
  });

  it("gives each templated platform an example its own template makes", () => {
    for (const platform of SCHOOL_PLATFORMS.filter((entry) => entry.template))
      expect(schoolSiteUrl(platform.id, "yourschool")).toBe(platform.example);
  });
});

describe("homework platforms", () => {
  it("are school platforms with a fixed address and an assignment platform of the same id", () => {
    for (const id of ["gradescope", "webassign", "cengage", "pearson"] as const) {
      expect(schoolSiteUrl(id, "")).toBe(schoolPlatform(id).url);
      expect(schoolSiteAssignmentPlatform(id)).toBe(id);
    }
    expect(schoolSiteUrl("gradescope", "http://evil.example")).toBe("https://www.gradescope.com");
  });
});

describe("schoolSiteUrl", () => {
  it("fills a platform's template from a bare school name", () => {
    expect(schoolSiteUrl("canvas", " UMich ")).toBe("https://umich.instructure.com");
  });

  it("keeps a school's own address and path, without its query or fragment", () => {
    expect(schoolSiteUrl("moodle", "learn.example.edu/moodle/?lang=en#top")).toBe(
      "https://learn.example.edu/moodle",
    );
    expect(schoolSiteUrl("brightspace", "https://brightspace.example.edu/")).toBe(
      "https://brightspace.example.edu",
    );
  });

  it("uses the shared address of a platform every school is on, whatever was typed", () => {
    expect(schoolSiteUrl("google_classroom", "http://evil.example")).toBe(
      "https://classroom.google.com",
    );
  });

  it("refuses an address bots could not safely open", () => {
    for (const typed of [
      "",
      "http://learn.example.edu",
      "ftp://learn.example.edu",
      "https://user:pass@learn.example.edu",
      "https://169.254.169.254",
      "learn",
      "javascript:alert(1)",
    ])
      expect(schoolSiteUrl("other", typed)).toBeUndefined();
  });
});

describe("schoolSiteUrl with odd input", () => {
  const typed = [
    "UMich",
    "umich.instructure.com",
    "https://umich.instructure.com/courses/1?token=secret#x",
    "  https://learn.example.edu/a//b//  ",
    "learn.example.edu:8443/moodle",
    "https://xn--bcher-kva.example/kurs",
    "bücher.example/kurs",
    "https://learn.example.edu/%2e%2e/admin",
    "https://learn.example.edu/a b",
    "https://user@learn.example.edu",
    "https://:pw@learn.example.edu",
    "https://localhost/a",
    "https://127.0.0.1",
    "https://[::1]",
    "https://metadata.google.internal",
    "HTTPS://LEARN.EXAMPLE.EDU/Moodle",
    "data:text/html,hi",
    "file:///etc/passwd",
    "//learn.example.edu",
    "learn.example.edu/\u0000x",
    "a".repeat(3_000),
    "learn.example.edu/" + "x/".repeat(1_000),
  ];

  it("only ever gives an HTTPS address with no login, query or fragment, stable when saved again", () => {
    for (const platform of SCHOOL_PLATFORMS) {
      for (const text of typed) {
        const url = schoolSiteUrl(platform.id, text);
        if (url === undefined) continue;
        const parsed = new URL(url);
        expect(parsed.protocol).toBe("https:");
        expect(parsed.username + parsed.password + parsed.search + parsed.hash).toBe("");
        expect(url.endsWith("/")).toBe(false);
        // Saving the saved address again gives the same address, so editing a site is a no-op.
        expect(schoolSiteUrl(platform.id, url)).toBe(url);
      }
    }
  });

  it("drops a token in the query of a pasted address", () => {
    expect(schoolSiteUrl("canvas", "https://umich.instructure.com/courses/1?token=secret#x")).toBe(
      "https://umich.instructure.com/courses/1",
    );
  });
});

describe("schoolSiteLogin", () => {
  it("saves the login on the site and also fills it on the platform's and the school's sign-in pages", () => {
    expect(
      schoolSiteLogin("google_classroom", "https://classroom.google.com", "sso.example.edu/login"),
    ).toEqual({
      origin: "https://classroom.google.com",
      alsoOn: ["https://accounts.google.com", "https://sso.example.edu"],
    });
  });

  it("refuses a sign-in page a login can't be saved for", () => {
    expect(
      schoolSiteLogin("canvas", "https://umich.instructure.com", "http://sso.example.edu"),
    ).toBeUndefined();
  });
});

describe("schoolSiteAddress", () => {
  it("shows the host and path", () => {
    expect(schoolSiteAddress("https://learn.example.edu/moodle")).toBe("learn.example.edu/moodle");
  });
});
