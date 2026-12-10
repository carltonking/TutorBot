import { deferred } from "@rakazo/core/test-async";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AlertTarget } from "./background-alerts.js";
import { alertFromFrame, createBackgroundAlerts } from "./background-alerts.js";

const target: AlertTarget = { url: "https://tutor.example", spaceId: "space-1", sounds: false };
const alert = {
  kind: "completion" as const,
  title: "Calculus Tutor",
  body: "Updates in Calculus II",
  spaceId: "space-1",
  botId: "bot-1",
  threadId: "thread-1",
};

/** A stream that yields `frames`, then stays open until the follow is stopped. */
async function* openStream(frames: unknown[], signal: AbortSignal) {
  yield* frames;
  const closed = deferred();
  signal.addEventListener("abort", () => closed.resolve(), { once: true });
  await closed.promise;
}

afterEach(() => {
  vi.useRealTimers();
});

describe("background alerts", () => {
  it("shows each alert frame and ignores the stream's other signals", async () => {
    const show = vi.fn();
    const alerts = createBackgroundAlerts({
      follow: async (_target, signal) =>
        openStream([{ type: "roster" }, { type: "alert", alert }, { type: "heartbeat" }], signal),
      show,
      signedOut: vi.fn(),
    });
    alerts.update(target);
    await vi.waitFor(() => expect(show).toHaveBeenCalledWith(alert, target));
    expect(show).toHaveBeenCalledOnce();
    alerts.update(null);
  });

  it("stops following when no target is left, and keeps one stream for the same target", async () => {
    const follow = vi.fn(async (_target: AlertTarget, signal: AbortSignal) =>
      openStream([], signal),
    );
    const alerts = createBackgroundAlerts({ follow, show: vi.fn(), signedOut: vi.fn() });
    alerts.update(target);
    alerts.update({ ...target });
    await vi.waitFor(() => expect(follow).toHaveBeenCalledOnce());
    const signal = follow.mock.calls[0]![1];
    alerts.update(null);
    expect(signal.aborted).toBe(true);
    expect(alerts.following()).toBe(false);
  });

  it("follows again after a failed stream, waiting longer each time", async () => {
    vi.useFakeTimers();
    const follow = vi
      .fn<(target: AlertTarget, signal: AbortSignal) => Promise<AsyncIterable<unknown>>>()
      .mockRejectedValueOnce(new Error("offline"))
      .mockRejectedValueOnce(new Error("offline"))
      .mockImplementation(async (_target, signal) => openStream([], signal));
    const alerts = createBackgroundAlerts({ follow, show: vi.fn(), signedOut: vi.fn() });
    alerts.update(target);
    await vi.advanceTimersByTimeAsync(999);
    expect(follow).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(follow).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(1_999);
    expect(follow).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(1);
    expect(follow).toHaveBeenCalledTimes(3);
    alerts.update(null);
  });

  it("stops when the server no longer knows the person, until a page reports again", async () => {
    vi.useFakeTimers();
    const follow = vi
      .fn<(target: AlertTarget, signal: AbortSignal) => Promise<AsyncIterable<unknown>>>()
      .mockRejectedValue(Object.assign(new Error("Unauthorized"), { status: 401 }));
    const signedOut = vi.fn();
    const alerts = createBackgroundAlerts({ follow, show: vi.fn(), signedOut });
    alerts.update(target);
    await vi.advanceTimersByTimeAsync(120_000);
    expect(signedOut).toHaveBeenCalledOnce();
    expect(follow).toHaveBeenCalledOnce();
    expect(alerts.following()).toBe(false);
    alerts.update(target);
    expect(follow).toHaveBeenCalledTimes(2);
    alerts.update(null);
  });

  it("reads only frames that carry a whole alert", () => {
    expect(alertFromFrame({ type: "alert", alert })).toEqual(alert);
    expect(alertFromFrame({ type: "alert", alert: { ...alert, threadId: undefined } })).toBe(
      undefined,
    );
    expect(alertFromFrame(null)).toBe(undefined);
  });
});
