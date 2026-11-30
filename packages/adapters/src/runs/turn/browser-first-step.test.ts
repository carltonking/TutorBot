import { describe, expect, it } from "vitest";
import { browserFirstStep } from "./browser-first-step.js";

describe("browser-first steps", () => {
  it("opens an explicitly supplied secure website", () => {
    expect(
      browserFirstStep(
        [{ kind: "text", text: "Open in the bot browser: https://portal.example.edu" }],
        false,
      ),
    ).toEqual({
      name: "browser_navigate",
      args: { url: "https://portal.example.edu/" },
    });
  });

  it("inspects the open page for an explicit read", () => {
    expect(
      browserFirstStep(
        [{ kind: "text", text: "Read the current browser page: list my due dates." }],
        false,
      ),
    ).toEqual({
      name: "browser_snapshot",
      args: {},
    });
  });

  it("inspects the page after the user has handed back control", () => {
    expect(browserFirstStep(undefined, true)).toEqual({ name: "browser_snapshot", args: {} });
  });

  it("leaves ordinary chat to the model", () => {
    expect(
      browserFirstStep(
        [{ kind: "text", text: "How do I open https://portal.example.edu?" }],
        false,
      ),
    ).toBeUndefined();
  });
});
