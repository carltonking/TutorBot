import { desktop } from "../desktop-state.js";

type OpenOnce = (targetUrl: string, switching: boolean) => Promise<boolean>;

/**
 * Keeps one app open in flight. A launch or reopen joins it. A server switch
 * never adopts another open's result (that open may be for a different server
 * and accepts the web app's error screen), so it fails while one is running.
 */
export function createAppOpener(openOnce: OpenOnce) {
  let inFlight: Promise<boolean> | null = null;
  return {
    busy: () => inFlight !== null,
    open(targetUrl: string, { switching = false } = {}): Promise<boolean> {
      if (inFlight !== null) return switching ? Promise.resolve(false) : inFlight;
      inFlight = openOnce(targetUrl, switching).finally(() => {
        inFlight = null;
      });
      return inFlight;
    },
  };
}

/**
 * Opens the app again because the person asked: the dock, the tray, a notification or launching it
 * again. The window it makes is shown, even after a launch at login started the app hidden.
 */
export function reopenApp(
  opener: Pick<ReturnType<typeof createAppOpener>, "open">,
  then: { showSetup: () => void; opened: () => void },
): void {
  desktop.launchHidden = false;
  if (desktop.currentTargetUrl === null) return then.showSetup();
  void opener.open(desktop.currentTargetUrl).then((opened) => {
    if (opened) then.opened();
  });
}
