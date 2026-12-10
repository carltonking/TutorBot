import { chatAlertNeedsAttention } from "@rakazo/contracts";
import { bestEffort } from "@rakazo/logging";
import type { Session } from "electron";
import { app, Notification } from "electron";
import { desktop, permissionTarget } from "../desktop-state.js";
import { handleIpc } from "../ipc/ipc.js";
import { launcherExecutable } from "../page-apps/page-app-launch.js";
import { serverHeadersFor } from "../setup/setup-config.js";
import { createBadge } from "../system/badge.js";
import { reportDesktopError } from "../system/monitoring.js";
import type { ParsedDeepLink } from "../windows/deep-link.js";
import { alertChatLink } from "../windows/deep-link.js";
import { revealSecondInstanceWindow, secondInstanceWindow } from "../windows/second-instance.js";
import { followAlertStream } from "./alert-stream.js";
import { parseAlertTarget, readAlertTarget, writeAlertTarget } from "./alert-target.js";
import type { AlertTarget } from "./background-alerts.js";
import { createBackgroundAlerts } from "./background-alerts.js";
import { createOpenAtLogin, launchedAtLogin } from "./open-at-login.js";
import { needsTray, startTray } from "./tray.js";

/** An app window's page shows its own banners; only a windowless app needs the main process to. */
function appWindowShowsAlerts(): boolean {
  return desktop.mainWindow !== null && !desktop.mainWindow.isDestroyed();
}

/** The reported target, while it is still the server the app opens. */
function currentTarget(reported: AlertTarget | null): AlertTarget | null {
  const opens = desktop.currentTargetUrl === null ? null : URL.parse(desktop.currentTargetUrl);
  return reported !== null && opens?.origin === reported.url ? reported : null;
}

/**
 * The app while no window is open: alerts as system notifications that open their chat, a badge
 * that keeps counting, a tray icon on Windows and Linux so the app stays reachable, and opening at
 * login when the person asks for it. Called once the app is ready, before any window opens.
 */
export async function startBackgroundMode(deps: {
  userDataDir: string;
  sessionFor: (url: string) => Promise<Session>;
  /** Opens the app window, or the setup window when no server is chosen. */
  reopen: () => void;
  /** Opens the app at a chat, as a link to it would. */
  openChat: (link: ParsedDeepLink) => void;
}) {
  let reported = await readAlertTarget(deps.userDataDir);
  const openApp = () => {
    const win = secondInstanceWindow(desktop.setupWindow, desktop.mainWindow);
    if (win === null) return deps.reopen();
    clearTimeout(desktop.warmWindowTimer);
    revealSecondInstanceWindow(win);
  };
  const shown = new Set<Notification>();
  const alerts = createBackgroundAlerts({
    follow: async (target, signal) =>
      followAlertStream(
        await deps.sessionFor(target.url),
        target,
        serverHeadersFor(target.url, desktop.currentSetup),
        signal,
      ),
    show: (alert, target) => {
      if (appWindowShowsAlerts() || !Notification.isSupported()) return;
      const notification = new Notification({
        title: alert.title,
        body: alert.body,
        silent: !(target.sounds && chatAlertNeedsAttention(alert.kind)),
      });
      // Held until it goes, so a click still reaches its handler.
      shown.add(notification);
      notification.on("click", () => {
        const link = alertChatLink(alert);
        if (link === null) openApp();
        else deps.openChat(link);
      });
      notification.on("close", () => shown.delete(notification));
      notification.show();
      badge.bump();
    },
    signedOut: () => badge.clear(),
  });
  const badge = createBadge(
    (count) => app.setBadgeCount(count),
    () => !desktop.quitting && currentTarget(reported) !== null,
  );
  const refresh = () =>
    alerts.update(appWindowShowsAlerts() || desktop.quitting ? null : currentTarget(reported));
  app.on("browser-window-created", (_event, win) => {
    // Any window shown ends a launch at login's hidden start.
    win.on("show", () => {
      desktop.launchHidden = false;
    });
    // `desktop.mainWindow` is assigned after the window is made and cleared after it closes.
    win.once("closed", () => setImmediate(refresh));
    setImmediate(refresh);
  });
  app.on("before-quit", () => alerts.update(null));

  handleIpc("desktop.badge.set", badge.set);
  handleIpc("desktop.alerts.follow", async (_event, input) => {
    const url = permissionTarget()?.url;
    const next = parseAlertTarget({ ...(typeof input === "object" ? input : {}), url });
    if (next === null || JSON.stringify(next) === JSON.stringify(reported)) return;
    reported = next;
    await bestEffort("save the alert target", writeAlertTarget(deps.userDataDir, next));
  });
  const openAtLogin = createOpenAtLogin({
    platform: process.platform,
    env: process.env,
    name: app.name,
    executable: launcherExecutable(process.env, process.execPath),
    getLoginItemSettings: (options) => app.getLoginItemSettings(options),
    setLoginItemSettings: (settings) => app.setLoginItemSettings(settings),
  });
  // An unpackaged build would register the development Electron binary; the preload offers
  // neither call there.
  handleIpc("desktop.openAtLogin.get", () => (app.isPackaged ? openAtLogin.get() : false));
  handleIpc("desktop.openAtLogin.set", async (_event, open) => {
    if (!app.isPackaged) return false;
    return typeof open === "boolean" ? openAtLogin.set(open) : openAtLogin.get();
  });

  desktop.closesToBackground =
    needsTray(process.platform) &&
    process.env.RAKAZO_DISABLE_WARM_WINDOW !== "1" &&
    startTray(openApp);
  let atLogin = false;
  try {
    atLogin = launchedAtLogin(
      process.platform,
      process.argv,
      () => app.getLoginItemSettings().wasOpenedAtLogin,
    );
  } catch (error) {
    reportDesktopError(error, "desktop.startup");
  }
  // Without a tray, a hidden window on Windows or Linux would leave the app unreachable.
  desktop.launchHidden = atLogin && (process.platform === "darwin" || desktop.closesToBackground);
}
