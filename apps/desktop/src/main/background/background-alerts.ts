import type { ChatAlert } from "@rakazo/contracts";
import { ChatAlertSchema } from "@rakazo/contracts";
import { abortableDelay } from "@rakazo/core";

/** Whose alerts to follow: the server the app window showed and the Space its page had selected. */
export interface AlertTarget {
  url: string;
  spaceId: string | null;
  /** The person's choice to hear alerts that need attention. */
  sounds: boolean;
}

export interface BackgroundAlertDeps {
  /** The server's `notifications.subscribe` frames, ending when the stream does. */
  follow: (target: AlertTarget, signal: AbortSignal) => Promise<AsyncIterable<unknown>>;
  show: (alert: ChatAlert, target: AlertTarget) => void;
  /** The server no longer knows the person, so nothing counted for them is still unread. */
  signedOut: () => void;
}

const FIRST_RETRY_MS = 1_000;
const MAX_RETRY_MS = 60_000;

export function alertFromFrame(frame: unknown): ChatAlert | undefined {
  if (typeof frame !== "object" || frame === null || !("alert" in frame)) return undefined;
  const parsed = ChatAlertSchema.safeParse(frame.alert);
  return parsed.success ? parsed.data : undefined;
}

function unauthorized(error: unknown): boolean {
  const status = (error as { status?: unknown } | null)?.status;
  return status === 401 || status === 403;
}

/**
 * Run alerts while no app window can show them. The app window's page shows its own banners; once
 * it is gone (closed into the tray, or destroyed after the warm period on macOS) or was never
 * opened (a launch at login), the main process follows the same stream through the same signed-in
 * session. A stream that ends is followed again after a second, and one that keeps failing after
 * a growing wait. Nothing is read on a timer: each wait only reopens the stream.
 */
export function createBackgroundAlerts(deps: BackgroundAlertDeps) {
  let current: { key: string; stop: AbortController } | null = null;

  async function run(target: AlertTarget, signal: AbortSignal) {
    let failures = 0;
    while (!signal.aborted) {
      try {
        for await (const frame of await deps.follow(target, signal)) {
          failures = 0;
          const alert = alertFromFrame(frame);
          if (alert && !signal.aborted) deps.show(alert, target);
        }
      } catch (error) {
        if (signal.aborted) return;
        // Signed out: wait for a page to report a signed-in Space again.
        if (unauthorized(error)) {
          if (current?.stop.signal === signal) current = null;
          deps.signedOut();
          return;
        }
        failures++;
      }
      const wait = failures > 0 ? FIRST_RETRY_MS * 2 ** (failures - 1) : FIRST_RETRY_MS;
      await abortableDelay(Math.min(wait, MAX_RETRY_MS), signal);
    }
  }

  return {
    /** Follow `target`, or stop when it is null; the same target keeps its stream. */
    update(target: AlertTarget | null) {
      const key = target === null ? null : JSON.stringify(target);
      if (current?.key === key) return;
      current?.stop.abort();
      current = null;
      if (target === null || key === null) return;
      const stop = new AbortController();
      current = { key, stop };
      void run(target, stop.signal);
    },
    following(): boolean {
      return current !== null;
    },
  };
}
