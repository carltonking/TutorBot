import { SchoolPlatformId } from "@rakazo/contracts";
import { describe, expect, it } from "vitest";
import {
  SCHOOL_PLATFORMS,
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
