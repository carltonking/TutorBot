import type { WebContents } from "electron";
import type { IpcCaller } from "../ipc/ipc.js";

const MAX_BADGE = 9999;

/**
 * The dock or taskbar count. The app window sets it; while no window is open, `bump` adds the
 * alerts the main process shows, until a window sets the true count again.
 */
export function createBadge(
  setBadgeCount: (count: number) => boolean,
  /** Whether alerts are still followed once the window that set the count is gone. */
  keepWithoutWindow: () => boolean = () => false,
) {
  // The window that set the count. A destroyed window runs no React cleanup, so clear its count
  // here unless a replacement window has taken over or the main process keeps counting.
  let owner: WebContents | null = null;
  let count = 0;
  const apply = (next: number): boolean => {
    count = next;
    try {
      return setBadgeCount(next);
    } catch {
      // Platforms without badges have nothing to show.
      return false;
    }
  };
  return {
    set(event: Pick<IpcCaller, "sender">, value: unknown): boolean {
      const valid = typeof value === "number" && Number.isInteger(value) && value >= 0;
      const sender = event.sender;
      if (owner !== sender) {
        owner = sender;
        sender.once("destroyed", () => {
          if (owner !== sender) return;
          owner = null;
          if (!keepWithoutWindow()) apply(0);
        });
      }
      return apply(valid ? Math.min(value, MAX_BADGE) : 0);
    },
    /** One more unread chat the main process told the person about. */
    bump(): void {
      if (owner === null) apply(Math.min(count + 1, MAX_BADGE));
    },
    /** Clears the count the main process kept, as when the person is signed out. */
    clear(): void {
      if (owner === null) apply(0);
    },
  };
}
