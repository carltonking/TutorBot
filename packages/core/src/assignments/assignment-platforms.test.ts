import { describe, expect, it } from "vitest";
import {
  assignmentCourseKey,
  assignmentDeepLink,
  assignmentListKey,
  courseCodeIn,
  currentAssignmentListKey,
  hostWithin,
  platformForPage,
  syncSiteFor,
  withoutLinkSecrets,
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

  it("drops signed-link and session parameters, and a session id in the path", () => {
    const host = "school.example.edu";
    expect(
      assignmentDeepLink(
        `https://${host}/files/1/download;jsessionid=ABC123?verifier=v&X-Amz-Signature=s&X-Amz-Credential=c&otp=1&hmac=h&page=2`,
        host,
      ),
    ).toBe(`https://${host}/files/1/download?page=2`);
  });

  it("cleans a link saved before its session parts were dropped, keeping the rest", () => {
    expect(
      withoutLinkSecrets("https://school.example.edu/a;jsessionid=XYZ?verifier=v&course=3#top"),
    ).toBe("https://school.example.edu/a?course=3#top");
    expect(withoutLinkSecrets("https://school.example.edu/a?course=3")).toBe(
      "https://school.example.edu/a?course=3",
    );
  });

  it("drops keys, secrets, signatures and sign-in assertions, in the query or the fragment", () => {
    for (const name of ["api_key", "apikey", "client_secret", "oauth_signature", "SAMLResponse"])
      expect(withoutLinkSecrets(`https://school.example.edu/a?${name}=S&course=3`)).toBe(
        "https://school.example.edu/a?course=3",
      );
    expect(withoutLinkSecrets("https://school.example.edu/a#/route?access_token=S&x=1")).toBe(
      "https://school.example.edu/a#/route?x=1",
    );
    expect(withoutLinkSecrets("https://school.example.edu/a#access_token=S")).toBe(
      "https://school.example.edu/a",
    );
  });

  it("drops a password by any name, such as WebAssign's UserPass, and keeps similar names", () => {
    for (const name of ["UserPass", "user_password", "passwd", "Password"])
      expect(withoutLinkSecrets(`https://school.example.edu/a?${name}=S&course=3`)).toBe(
        "https://school.example.edu/a?course=3",
      );
    expect(withoutLinkSecrets("https://school.example.edu/a?passage=3&bypassed=1")).toBe(
      "https://school.example.edu/a?passage=3&bypassed=1",
    );
  });

  it("keys a WebAssign list without its session or per-visit parameters", () => {
    const list = "https://www.webassign.net/v4cgi/student.pl?course=9&UserPass=SECRET";
    const key = assignmentListKey(`${list}&x=1760000000&d=1&t=77&c=3`);
    expect(key).toBe("webassign.net/v4cgi/student.pl?course=9");
    expect(key).toBe(assignmentListKey(`${list}&x=1760009999&t=78`));
    // Another host keeps a parameter of the same name.
    expect(assignmentListKey("https://lms.example.edu/list?x=1&course=9")).toBe(
      "lms.example.edu/list?course=9&x=1",
    );
  });

  it("rewrites a list key stored before those parameters were dropped", () => {
    expect(
      currentAssignmentListKey("webassign.net/v4cgi/student.pl?UserPass=SECRET&course=9&x=1&t=2"),
    ).toBe("webassign.net/v4cgi/student.pl?course=9");
    const kept = "lms.example.edu/d2l/lms/dropbox/user/folders_list.d2l?ou=7";
    expect(currentAssignmentListKey(kept)).toBe(kept);
  });

  it("keys a list by its address, whichever page or sort of it", () => {
    expect(
      assignmentListKey(
        "https://www.lms.example.edu/d2l/lms/dropbox/user/folders_list.d2l?page=2&ou=7&token=S",
      ),
    ).toBe(assignmentListKey("https://lms.example.edu/d2l/lms/dropbox/user/folders_list.d2l?ou=7"));
    expect(
      assignmentListKey("https://lms.example.edu/d2l/lms/quizzing/user/quizzes_list.d2l?ou=7"),
    ).not.toBe(
      assignmentListKey("https://lms.example.edu/d2l/lms/dropbox/user/folders_list.d2l?ou=7"),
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

  it("keeps a homework platform's saved name on its other hosts", () => {
    const saved = [{ platform: "cengage" as const, url: "https://login.cengage.com" }];
    expect(platformForPage("https://ng.cengage.com/static/nb/ui/evo/index.html", saved)).toEqual({
      platform: "cengage",
      host: "cengage.com",
    });
  });

  it("accepts Connect's assignment player and Gradescope's regional sites with no setup", () => {
    expect(platformForPage("https://ezto.mheducation.com/ext/map/index.html", [])?.platform).toBe(
      "connect",
    );
    expect(platformForPage("https://www.gradescope.ca/courses/1", [])?.platform).toBe("gradescope");
  });

  it("is nothing for a site the student never added", () => {
    expect(
      platformForPage("https://other-school.instructure.org/courses/1", sites),
    ).toBeUndefined();
  });
});

describe("the site a sync counts a page toward", () => {
  it("is a homework platform's first host, whatever host or login page it was saved at", () => {
    const saved = [
      { platform: "other" as const, url: "https://www.gradescope.com" },
      { platform: "other" as const, url: "https://account.cengage.com/login" },
      { platform: "pearson" as const, url: "https://mylabmastering.pearson.com" },
    ];
    for (const [savedAt, read] of [
      ["https://www.gradescope.com", "https://gradescope.com/courses/1"],
      ["https://account.cengage.com/login", "https://ng.cengage.com/static/nb/ui/evo/index.html"],
      ["https://mylabmastering.pearson.com", "https://session.masteringchemistry.com/myct"],
    ] as const) {
      expect(syncSiteFor(read, saved)).toEqual(syncSiteFor(savedAt, saved));
    }
    expect(syncSiteFor("https://account.cengage.com/login", saved)).toEqual({
      platform: "cengage",
      host: "cengage.com",
    });
  });

  it("is a school's own learning platform by its saved host, never the platform's parent", () => {
    expect(syncSiteFor("https://school.instructure.com/courses/1", sites)).toEqual({
      platform: "canvas",
      host: "school.instructure.com",
    });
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
