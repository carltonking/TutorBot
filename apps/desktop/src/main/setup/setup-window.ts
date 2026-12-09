import path from "node:path";
import type { DesktopReachability, DesktopSetup } from "@rakazo/contracts";
import { parseServerHeaders } from "@rakazo/contracts";
import type { Session } from "electron";
import { app, BrowserWindow, screen, shell } from "electron";
import { desktop } from "../desktop-state.js";
import { desktopDirection, desktopLocale, desktopMessages, t } from "../i18n.js";
import { handleIpc } from "../ipc/ipc.js";
import { dockerDownloadUrl, isDesktopSetupLink } from "../this-computer/docker-cli.js";
import type { createAppOpener } from "../windows/app-opener.js";
import { developmentIcon, markOnce } from "../windows/app-window.js";
import { setupWindowOptions } from "../windows/window-options.js";
import { managedLocalOpenUrl, parseSetupInput } from "./setup-config.js";
import { writeSetup } from "./setup-store.js";

let setupSaveInProgress = false;
let onAppReadyCallback: (() => void) | undefined;

export function isSetupSaveInProgress(): boolean {
  return setupSaveInProgress;
}

function createSetupWindow(show: boolean) {
  const icon = developmentIcon();
  const win = new BrowserWindow({
    ...setupWindowOptions(process.platform, screen.getPrimaryDisplay().workAreaSize),
    show,
    ...(icon ? { icon } : {}),
    webPreferences: {
      preload: path.join(import.meta.dirname, "setup-preload.cjs"),
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      // A long pull runs while this window sits behind others; throttled timers would freeze it.
      backgroundThrottling: false,
    },
  });
  desktop.setupWindow = win;
  win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  win.once("closed", () => {
    if (desktop.setupWindow === win) desktop.setupWindow = null;
    // Closing setup without saving restores a connected session (Change Server cancel).
    restoreAppWindowAfterSetup();
  });
  void win.loadFile(path.join(import.meta.dirname, "setup.html"));
  markOnce("rk:main:setup-window-created");
  return win;
}
/** Phases of a quiet start that need the window: something the person must fix. */
const VISIBLE_STACK_PHASES = new Set(["docker-missing", "docker-not-running", "failed"]);
/** A quiet start that takes longer than this, such as a long download, shows its progress. */
const QUIET_START_LIMIT_MS = 45_000;
let quietTimer: NodeJS.Timeout | undefined;
let quietStart = false;

/** True while a quiet start keeps the setup window hidden; activating the app leaves it so. */
export function setupStartingQuietly(): boolean {
  return quietStart && desktop.setupWindow !== null && !desktop.setupWindow.isDestroyed();
}

/**
 * Relaunching a saved "This computer" setup: the window loads hidden and opens the app once the
 * stack is ready, so only a long download or a start that needs the person shows it.
 */
export function startSetupQuietly() {
  const win = showSetupWindow(null, { quiet: true });
  quietStart = true;
  clearTimeout(quietTimer);
  quietTimer = setTimeout(() => revealSetupWindow(win), QUIET_START_LIMIT_MS);
}

/** Shows a quiet setup window when the stack reaches a phase the person should see. */
export function stackPhaseChanged(phase: string) {
  const win = desktop.setupWindow;
  if (win !== null && VISIBLE_STACK_PHASES.has(phase)) revealSetupWindow(win);
}

function revealSetupWindow(win: BrowserWindow) {
  clearTimeout(quietTimer);
  quietStart = false;
  if (win.isDestroyed() || win.isVisible() || desktop.setupWindow !== win) return;
  win.show();
  win.focus();
}

/** Hide the app while setup is open; do not clear the saved target until a new one opens. */
export function showSetupWindow(error: string | null = null, options: { quiet?: boolean } = {}) {
  desktop.setupError = error;
  if (!options.quiet) {
    clearTimeout(quietTimer);
    quietStart = false;
  }

  let win: BrowserWindow;
  if (desktop.setupWindow !== null && !desktop.setupWindow.isDestroyed()) {
    // A save the page is awaiting answers with the error itself; reloading would drop what was typed.
    if (error !== null && !setupSaveInProgress) desktop.setupWindow.reload();
    win = desktop.setupWindow;
  } else {
    win = createSetupWindow(!options.quiet);
  }
  if (desktop.mainWindow !== null && !desktop.mainWindow.isDestroyed()) desktop.mainWindow.hide();
  if (options.quiet) return win;
  win.show();
  win.focus();
  return win;
}
function restoreAppWindowAfterSetup() {
  // A launch at login whose quiet setup opened the app keeps it out of sight.
  if (desktop.quitting || desktop.launchHidden) return;
  if (desktop.setupWindow !== null && !desktop.setupWindow.isDestroyed()) return;
  if (
    desktop.mainWindow === null ||
    desktop.mainWindow.isDestroyed() ||
    desktop.currentTargetUrl === null
  )
    return;
  clearTimeout(desktop.warmWindowTimer);
  desktop.mainWindow.show();
  desktop.mainWindow.focus();
  if (!setupSaveInProgress) onAppReadyCallback?.();
}
/** Watch for a renderer crash until setup is persisted (or the switch is abandoned). */
function watchRendererUntilCommitted(win: BrowserWindow) {
  let crashed = false;
  const onGone = () => {
    crashed = true;
  };
  win.webContents.once("render-process-gone", onGone);
  return {
    crashed: () => crashed || (!win.isDestroyed() && win.webContents.isCrashed()),
    dispose: () => {
      if (!win.isDestroyed()) win.webContents.removeListener("render-process-gone", onGone);
    },
  };
}
export function destroySetupWindow() {
  const setup = desktop.setupWindow;
  desktop.setupWindow = null;
  if (setup !== null && !setup.isDestroyed()) setup.destroy();
}
type SetupIpcDeps = {
  userDataDir: string;
  appOpener: ReturnType<typeof createAppOpener>;
  probeServer: (
    rawUrl: string,
    signal?: AbortSignal,
    headers?: Record<string, string>,
  ) => Promise<DesktopReachability>;
  configureHeaderSession: (value: Session | undefined) => void;
  syncHostComputerAccess: () => void;
  commitPendingAppSwitch: () => void;
  abandonPendingAppSwitch: (
    previousSetup: DesktopSetup | null,
    previousUrl: string | null,
  ) => "restored" | "kept";
  recoverFromCrashedSave: (
    userDataDir: string,
    previousSetup: DesktopSetup | null,
    previousUrl: string | null,
  ) => Promise<string>;
  stopStackLeftBehind: (previousMode: DesktopSetup["mode"] | undefined) => void;
  /** Picks the stack This computer runs on, if launch left that open. */
  settleLocalStack: () => Promise<void>;
  /** Runs once the app window is committed and setup is closed (e.g. pending deep link). */
  onAppReady?: () => void;
};

/** The setup window's IPC. The channel map keeps a connected TutorBot server from calling any of it. */
export function registerSetupIpc({
  userDataDir,
  appOpener,
  probeServer,
  configureHeaderSession,
  syncHostComputerAccess,
  commitPendingAppSwitch,
  abandonPendingAppSwitch,
  recoverFromCrashedSave,
  stopStackLeftBehind,
  settleLocalStack,
  onAppReady,
}: SetupIpcDeps) {
  onAppReadyCallback = onAppReady;
  // Synchronous so the setup page has its language before it first paints.
  handleIpc("desktop.setup.locale", () => ({
    lang: desktopLocale(),
    dir: desktopDirection(),
    messages: desktopMessages(),
  }));
  handleIpc("desktop.setup.state", () => ({
    defaultLocalUrl: desktop.localStack.webUrl(),
    saved: desktop.currentSetup,
    error: desktop.setupError ?? undefined,
  }));

  handleIpc("desktop.setup.test", async (_event, url, headers) => {
    if (typeof url !== "string") return { ok: false, error: t("Enter a server address.") };
    const parsedHeaders = parseServerHeaders(headers ?? {});
    if (parsedHeaders === null) return { ok: false, error: t("Invalid custom headers") };
    return probeServer(url, undefined, parsedHeaders);
  });

  handleIpc("desktop.setup.save", async (_event, payload) => {
    // A launch still loading counts too: the switch must open and check its own server.
    if (setupSaveInProgress || appOpener.busy())
      return { ok: false, error: t("A connection attempt is already running.") };
    setupSaveInProgress = true;
    desktop.setupError = null;
    const previousSetup = desktop.currentSetup;
    const previousUrl = desktop.currentTargetUrl;
    try {
      const setup = parseSetupInput(payload);
      if (setup === null) {
        return {
          ok: false,
          error: t(
            "Enter a valid server address. Public servers require HTTPS; a new local instance must use localhost.",
          ),
        };
      }

      // Only open the exact origin selected and authenticated by the managed stack.
      let openSetup = setup;
      if (setup.mode === "new") {
        await settleLocalStack();
        const managedUrl = managedLocalOpenUrl(setup.serverUrl, desktop.localStack.webUrl());
        if (managedUrl === null || !(await desktop.localStack.matchesDesiredStack())) {
          return {
            ok: false,
            error: t("The app-managed TutorBot services are not ready. Retry setup."),
          };
        }
        openSetup = { mode: "new", serverUrl: managedUrl };
      }

      const reachability = await probeServer(openSetup.serverUrl, undefined, openSetup.headers);
      if (!reachability.ok) return { ok: false, error: reachability.error };

      // Open before persisting so a failed renderer load keeps the last working setup.
      desktop.currentSetup = openSetup;
      const opened = await appOpener.open(openSetup.serverUrl, { switching: true });
      if (!opened) {
        desktop.currentSetup = previousSetup;
        configureHeaderSession(desktop.mainWindow?.webContents.session);
        syncHostComputerAccess();
        // The opener reports why through showSetupWindow; hand it to the page as this answer.
        const detail = desktop.setupError;
        desktop.setupError = null;
        return {
          ok: false,
          error:
            detail ?? t("Could not open that server. The previous instance was left unchanged."),
        };
      }

      const appWindow = desktop.mainWindow;
      const rendererWatch =
        appWindow !== null && !appWindow.isDestroyed()
          ? watchRendererUntilCommitted(appWindow)
          : null;
      try {
        await writeSetup(userDataDir, openSetup);
        if (rendererWatch?.crashed()) {
          const message = await recoverFromCrashedSave(userDataDir, previousSetup, previousUrl);
          return { ok: false, error: message };
        }
        // Commit while the crash listener is still armed.
        commitPendingAppSwitch();
        if (rendererWatch?.crashed()) {
          const message = await recoverFromCrashedSave(userDataDir, previousSetup, previousUrl);
          return { ok: false, error: message };
        }
        destroySetupWindow();
        // Final check after setup closes — a crash in this gap still rolls back.
        if (rendererWatch?.crashed()) {
          const message = await recoverFromCrashedSave(userDataDir, previousSetup, previousUrl);
          return { ok: false, error: message };
        }
        // Only now is the switch final; a crash rollback above may restore the local server.
        stopStackLeftBehind(previousSetup?.mode);
        return { ok: true };
      } catch {
        const outcome = abandonPendingAppSwitch(previousSetup, previousUrl);
        return {
          ok: false,
          error:
            outcome === "restored"
              ? t("Could not save setup. The previous instance was restored.")
              : t("Connected, but could not save setup for the next launch. Try Continue again."),
        };
      } finally {
        rendererWatch?.dispose();
      }
    } finally {
      setupSaveInProgress = false;
      if (desktop.setupWindow === null) onAppReadyCallback?.();
    }
  });

  handleIpc("desktop.setup.quit", () => {
    app.quit();
  });
  handleIpc("desktop.setup.openLink", async (_event, link) => {
    if (!isDesktopSetupLink(link)) return;
    // An x64 build under Rosetta still needs the Apple silicon installer.
    const arch = app.runningUnderARM64Translation ? "arm64" : process.arch;
    await shell.openExternal(dockerDownloadUrl(process.platform, arch));
  });
  handleIpc("desktop.setup.stack.state", () => desktop.localStack.state());
  handleIpc("desktop.setup.stack.start", async () => {
    await settleLocalStack();
    // Respond right away; the setup window polls `stack.state` until a terminal phase.
    void desktop.localStack.start();
    return desktop.localStack.state();
  });
}
