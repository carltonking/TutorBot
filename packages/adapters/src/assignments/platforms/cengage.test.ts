import { JSDOM } from "jsdom";
import { describe, expect, it } from "vitest";
import { readCengage } from "./cengage.js";

const now = new Date("2026-09-21T12:00:00-04:00");

function read(page: string, platform: "mindtap" | "cengage" = "mindtap") {
  const url = new URL("https://ng.cengage.com/index.html?deploymentId=12");
  const { document } = new JSDOM(page, { url: url.href }).window;
  return { document, result: readCengage({ document, url, now, timeZone: "UTC" }, platform) };
}

describe("readCengage", () => {
  it("keeps a closed, unattempted MindTap zero as not started", () => {
    const page = `<div id="mtevo-ui"><div role="heading" aria-level="1">Sample MIS</div><div class="activity"><button id="activity-heading-123">Quiz: Module 02</button><span id="activity-status-123">Closed</span><span id="activity-date-123">Due Sep 20, 2026 @ 11:59 PM EDT</span><span class="node-info__number">0/60</span></div></div>`;
    expect(read(page).result.readings[0]).toMatchObject({
      platform: "mindtap",
      externalId: "123",
      type: "quiz",
      score: 0,
      points: 60,
      status: "not_started",
      dueAt: "2026-09-21T03:59:00.000Z",
    });
  });

  it("refreshes points from gradebook percentages without inventing missing scores", () => {
    const titles = ["Use It", "Quiz", "Reading"];
    const activities = titles
      .map(
        (title, i) =>
          `<div class="activity"><button id="activity-heading-${i}">${title}</button><span id="activity-status-${i}">${i === 1 ? "Closed" : "Submitted"}</span>${i === 0 ? '<span class="node-info__number">0/20</span>' : ""}</div>`,
      )
      .join("");
    const { document, result } = read(
      `<h1>Sample MIS</h1>${activities}<iframe name="6_APPDOCK"></iframe>`,
      "cengage",
    );
    expect(result.readings[0]?.platform).toBe("cengage");
    // This test only checks the first read, so fill the gradebook frame and read again.
    const frame = document.querySelector("iframe")?.contentDocument;
    if (!frame) throw new Error("jsdom should give the iframe a document");
    frame.body.innerHTML = ["100.0%", "0.0%", "--"]
      .map(
        (score, i) =>
          `<div class="ag-row"><span class="activity-name-button">${titles[i]}</span><div colid="score">${score}</div><div colid="submissions">${i === 0 ? "1" : "--"}</div></div>`,
      )
      .join("");
    const url = new URL("https://ng.cengage.com/index.html?deploymentId=12");
    const { readings } = readCengage({ document, url, now, timeZone: "UTC" }, "mindtap");
    expect(readings).toHaveLength(3);
    expect(readings[0]).toMatchObject({ externalId: "0", score: 20, points: 20, status: "graded" });
    expect(readings[1]?.status).toBe("not_started");
    expect(readings[2]?.score).toBeUndefined();
  });

  it("does not count a Not submitted or Unsubmitted activity as submitted", () => {
    for (const label of ["Not submitted", "Unsubmitted"]) {
      const page = `<div id="mtevo-ui"><div role="heading" aria-level="1">Sample MIS</div><div class="activity"><button id="activity-heading-9">Quiz</button><span id="activity-status-9">${label}</span></div></div>`;
      expect(read(page).result.readings[0]?.status).toBe("not_started");
    }
  });

  it("matches a 5,000-row gradebook to activities without slowing down", () => {
    const n = 5000;
    const acts = Array.from(
      { length: n },
      (_, i) =>
        `<div class="activity"><button id="activity-heading-${i}">Act ${i}</button><span id="activity-status-${i}">Submitted</span><span class="node-info__number">0/10</span></div>`,
    ).join("");
    const grid = Array.from(
      { length: n },
      (_, i) =>
        `<div class="ag-row"><span class="activity-name-button">Act ${i}</span><div colid="score">50%</div></div>`,
    ).join("");
    const started = Date.now();
    const { result } = read(`<h1>Sample</h1>${acts}${grid}`);
    expect(result.readings[4999]?.score).toBe(5);
    expect(Date.now() - started).toBeLessThan(5000);
  });
});
