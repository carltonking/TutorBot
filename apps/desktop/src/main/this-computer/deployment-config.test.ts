import { describe, expect, it } from "vitest";
import {
  deploymentEnv,
  deploymentMasks,
  normalizeSmtpUrl,
  parseDeploymentFile,
  releaseDeploymentConfig,
} from "./deployment-config.js";

const SMTP_URL = "smtps://tutor.bot%40example.com:fake%2Fpass@smtp.example.com:465";

describe("releaseDeploymentConfig", () => {
  it("derives the sender from the SMTP user and keeps every set secret", () => {
    expect(
      releaseDeploymentConfig({
        DESKTOP_SMTP_URL: ` ${SMTP_URL} `,
        DESKTOP_GOOGLE_CLIENT_ID: "client.apps.example.com",
        DESKTOP_GOOGLE_CLIENT_SECRET: "fake-secret",
      }),
    ).toEqual({
      smtpUrl: SMTP_URL,
      emailFrom: "TutorBot <tutor.bot@example.com>",
      googleClientId: "client.apps.example.com",
      googleClientSecret: "fake-secret",
    });
  });

  it("leaves out unset and blank secrets, so those features stay off", () => {
    expect(releaseDeploymentConfig({})).toEqual({});
    expect(
      releaseDeploymentConfig({
        DESKTOP_SMTP_URL: "",
        DESKTOP_GOOGLE_CLIENT_ID: " ",
        DESKTOP_GOOGLE_CLIENT_SECRET: "",
      }),
    ).toEqual({});
  });

  it("refuses half a Google client", () => {
    expect(() => releaseDeploymentConfig({ DESKTOP_GOOGLE_CLIENT_ID: "client" })).toThrow(
      "together",
    );
  });

  it.each([
    "https://user%40example.com:fake@smtp.example.com",
    "smtps://user%40example.com@smtp.example.com:465",
    "smtps://not-an-address:fake@smtp.example.com:465",
    "smtps://bad%E0%A4%A@example.com:fake@smtp.example.com:465",
  ])("refuses an unusable SMTP URL without echoing it: %s", (url) => {
    expect(() => releaseDeploymentConfig({ DESKTOP_SMTP_URL: url })).toThrow(
      expect.objectContaining({ message: expect.not.stringContaining(url) }),
    );
  });

  it("refuses a value the .env could not hold literally", () => {
    expect(() =>
      releaseDeploymentConfig({
        DESKTOP_GOOGLE_CLIENT_ID: "client",
        DESKTOP_GOOGLE_CLIENT_SECRET: "it's",
      }),
    ).toThrow("DESKTOP_GOOGLE_CLIENT_SECRET");
  });
});

describe("separate SMTP address and app password", () => {
  it("builds the Gmail SMTP URL from the address and a spaced app password", () => {
    const config = releaseDeploymentConfig({
      DESKTOP_SMTP_USER: "tutor.bot@example.com",
      DESKTOP_SMTP_PASSWORD: "abcd efgh ijkl mnop",
    });
    expect(config.smtpUrl).toBe(
      "smtps://tutor.bot%40example.com:abcdefghijklmnop@smtp.gmail.com:465",
    );
    expect(config.emailFrom).toBe("TutorBot <tutor.bot@example.com>");
  });

  it("says which part is missing without repeating the value", () => {
    expect(() =>
      releaseDeploymentConfig({ DESKTOP_SMTP_USER: "tutor.bot", DESKTOP_SMTP_PASSWORD: "x" }),
    ).toThrow("whole sending address");
    expect(() => releaseDeploymentConfig({ DESKTOP_SMTP_URL: "abcdefghijklmnop" })).toThrow(
      "must start with smtps://",
    );
  });
});

describe("normalizeSmtpUrl", () => {
  it("accepts a plain @ in the address, a spaced app password and a missing port", () => {
    expect(
      normalizeSmtpUrl("smtps://tutor.bot@example.com:abcd efgh ijkl mnop@smtp.example.com"),
    ).toBe("smtps://tutor.bot%40example.com:abcdefghijklmnop@smtp.example.com:465");
    expect(normalizeSmtpUrl("smtps://tutor.bot%40example.com:abcd@smtp.example.com:465")).toBe(
      "smtps://tutor.bot%40example.com:abcd@smtp.example.com:465",
    );
  });
});

describe("deploymentMasks", () => {
  it("masks the decoded address and password a log would not hide by itself", () => {
    expect(deploymentMasks(releaseDeploymentConfig({ DESKTOP_SMTP_URL: SMTP_URL }))).toEqual([
      "tutor.bot@example.com",
      "fake/pass",
    ]);
    expect(deploymentMasks({})).toEqual([]);
  });
});

describe("deploymentEnv", () => {
  it("turns on SMTP email and Google sign-in for the local server", () => {
    expect(
      deploymentEnv({
        smtpUrl: SMTP_URL,
        emailFrom: "TutorBot <tutor.bot@example.com>",
        googleClientId: "client",
        googleClientSecret: "fake-secret",
      }),
    ).toEqual({
      EMAIL_PROVIDER: "smtp",
      SMTP_URL,
      EMAIL_FROM: "TutorBot <tutor.bot@example.com>",
      GOOGLE_CLIENT_ID: "client",
      GOOGLE_CLIENT_SECRET: "fake-secret",
    });
  });

  it("leaves a feature off when its settings are incomplete or unusable", () => {
    expect(deploymentEnv({ smtpUrl: SMTP_URL })).toEqual({});
    expect(deploymentEnv({ smtpUrl: "https://example.com", emailFrom: "a@b" })).toEqual({});
    expect(deploymentEnv({ smtpUrl: SMTP_URL, emailFrom: "it's <a@b>" })).toEqual({});
    expect(deploymentEnv({ googleClientId: "client" })).toEqual({});
    expect(deploymentEnv({ googleClientId: "client", googleClientSecret: 1 })).toEqual({});
    expect(deploymentEnv(["client"])).toEqual({});
  });
});

describe("parseDeploymentFile", () => {
  it("counts a missing or malformed file as no settings", () => {
    expect(parseDeploymentFile(null)).toEqual({});
    expect(parseDeploymentFile('{"smtpUrl":')).toEqual({});
    expect(parseDeploymentFile("{}")).toEqual({});
  });
});
