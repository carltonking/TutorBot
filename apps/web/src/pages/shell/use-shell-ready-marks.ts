import { useLayoutEffect } from "react";
import { markAfterPaint, markOnce } from "../../lib/platform/performance";
import { markShellReady } from "./space-switch";

/**
 * Whether the shell is ready: its bots have loaded and the open chat has its thread, or there is
 * no bot to open. Marks the first bots, thread and ready paint, and ends a space switch once ready.
 */
export function useShellReadyMarks({
  botsLoaded,
  inGroup,
  active,
  activeGroup,
  activeSnapshot,
  noBots,
  snapshotBotId,
}: {
  botsLoaded: boolean;
  inGroup: boolean;
  active: { id: string } | undefined;
  activeGroup: unknown;
  /** The open chat's thread, once read. */
  activeSnapshot: unknown;
  noBots: boolean;
  /** The bot whose thread was read last. */
  snapshotBotId: string | undefined;
}): boolean {
  const ready =
    botsLoaded &&
    (inGroup
      ? Boolean(activeGroup && activeSnapshot)
      : noBots || Boolean(active && activeSnapshot));
  useLayoutEffect(() => {
    if (botsLoaded) {
      markOnce("rk:renderer:bots-committed");
      markAfterPaint("rk:renderer:bots-painted");
    }
    if (active && snapshotBotId === active.id) {
      markOnce("rk:renderer:thread-committed");
      markAfterPaint("rk:renderer:thread-painted");
    }
    if (ready) {
      markShellReady();
      markOnce("rk:renderer:shell-ready");
      markAfterPaint("rk:renderer:shell-painted");
    }
  }, [active, botsLoaded, ready, snapshotBotId]);
  return ready;
}
