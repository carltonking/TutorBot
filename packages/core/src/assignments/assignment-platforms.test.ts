import { describe, expect, it } from "vitest";
import {
  assignmentCourseKey,
  assignmentDeepLink,
  courseCodeIn,
  hostWithin,
  platformForPage,
} from "./assignment-platforms.js";

const sites = [{ platform: "canvas" as const, url: "https://school.instructure.com" }];

describe("assignment deep links", () => {
  it("keeps a link on the platform's host and drops its fragment", () => {
    expect(
      assignmentDeepLink(
        "https://school.instructure.com/courses/1/assignments/2#submit",
        "school.instructure.com",
      ),
    ).toBe("https://school.instructure.com/courses/1/assignments/2");
  });

  it("refuses links to another site, look-alike hosts, plain HTTP and embedded logins", () => {
    for (const raw of [
      "https://evil.example/courses/1",
      "https://school.instructure.com.evil.example/a",
      "https://evilschool.instructure.com/a",
      "http://school.instructure.com/a",
      "https://user:pass@school.instructure.com/a",
      "javascript:alert(1)",
      "data:text/html,hi",
      "https://school.instructure.com:8443/a",
      "https://school.instructure.com@evil.example/a",
      "https://evil.example\\@school.instructure.com/a",
      "https://school.instructure.com./a",
      "//school.instructure.com/a",
    ]) {
      expect(assignmentDeepLink(raw, "school.instructure.com")).toBeUndefined();
    }
  });
});

describe("deep link source stability", () => {
  it("drops session-like query parameters but keeps ids, so a sync never saves duplicates", () => {
    const link = (token: string) =>
      assignmentDeepLink(
        `https://school.instructure.com/courses/1/assignments/2?id=7&session_token=${token}&sid=${token}`,
        "school.instructure.com",
      );
    expect(link("aaa")).toBe("https://school.instructure.com/courses/1/assignments/2?id=7");
    expect(link("aaa")).toBe(link("bbb"));
  });

  it("keeps parameters that only contain a session-like word, and a route in the fragment", () => {
    const host = "school.example.edu";
    expect(
      assignmentDeepLink(
        `https://${host}/quiz?assessmentId=101&classId=9&itemKey=42&sesskey=abc&authToken=t`,
        host,
      ),
    ).toBe(`https://${host}/quiz?assessmentId=101&classId=9&itemKey=42`);
    expect(assignmentDeepLink(`https://${host}/#/course/1/assignment/77?token=t`, host)).toBe(
      `https://${host}/#/course/1/assignment/77`,
    );
  });

  it("treats an empty site as matching nothing", () => {
    expect(hostWithin("school.instructure.com.", "")).toBe(false);
  });
});

describe("the platform a page belongs to", () => {
  it("is the saved school site when the page is on its host", () => {
    expect(platformForPage("https://school.instructure.com/courses/1/assignments", sites)).toEqual({
      platform: "canvas",
      host: "school.instructure.com",
    });
  });

  it("is a homework platform by its shared host", () => {
    expect(platformForPage("https://www.gradescope.com/courses/1", sites)).toEqual({
      platform: "gradescope",
      host: "gradescope.com",
    });
  });

  it("is a site saved by its address only, such as one signed in to with Google", () => {
    const saved = [{ platform: "other" as const, url: "https://www.icerynk.com" }];
    expect(
      platformForPage("https://www.icerynk.com/assignments?course=fa26-tech-ub-41-7w2-001", saved),
    ).toEqual({ platform: "other", host: "www.icerynk.com" });
  });

  it("is the homework platform for a site saved as another site on its host", () => {
    const saved = [{ platform: "other" as const, url: "https://www.gradescope.com" }];
    expect(platformForPage("https://www.gradescope.com/courses/1", saved)?.platform).toBe(
      "gradescope",
    );
  });

  it("is nothing for a site the student never added", () => {
    expect(
      platformForPage("https://other-school.instructure.org/courses/1", sites),
    ).toBeUndefined();
  });
});

describe("course keys", () => {
  it("finds a catalog code in a course name", () => {
    expect(courseCodeIn("Calculus II, MATH-UA 122 Fall 2026")).toBe("MATH-UA 122");
  });

  it("matches one course across platforms by its code, else by its name", () => {
    expect(assignmentCourseKey({ courseName: "MATH-UA 122 Calculus II" })).toBe(
      assignmentCourseKey({ courseName: "Calculus II (MATH-UA 122)" }),
    );
    expect(assignmentCourseKey({ courseName: "Sample  Course" })).toBe("name:sample course");
  });
});
