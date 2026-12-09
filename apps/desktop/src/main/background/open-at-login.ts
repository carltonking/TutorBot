import { mkdir, rm, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { LoginItemSettings, LoginItemSettingsOptions, Settings } from "electron";
import { desktopEntryText, desktopExecArgument } from "../page-apps/desktop-entry.js";

/** How the system starts the app at login on Windows and Linux: in the background, with no window. */
export const BACKGROUND_ARGUMENT = "--rakazo-background";
/** The preload offers `openAtLogin` only to app windows started with this argument. */
export const OPEN_AT_LOGIN_ARGUMENT = "--rakazo-open-at-login";

const AUTOSTART_FILE = "rakazo-desktop.desktop";

/** The XDG autostart folder Linux desktops read at login. */
export function autostartFile(env: NodeJS.ProcessEnv, home = os.homedir()): string {
  // The base directory spec says a relative path is invalid and to be ignored.
  const config = env.XDG_CONFIG_HOME;
  return path.join(
    config && path.isAbsolute(config) ? config : path.join(home, ".config"),
    "autostart",
    AUTOSTART_FILE,
  );
}

export function autostartEntry(input: { name: string; executable: string }): string {
  const exec = [input.executable, BACKGROUND_ARGUMENT].map(desktopExecArgument).join(" ");
  return [
    "[Desktop Entry]",
    "Type=Application",
    "Version=1.5",
    `Name=${desktopEntryText(input.name)}`,
    `Exec=${desktopEntryText(exec)}`,
    "Terminal=false",
    "X-GNOME-Autostart-enabled=true",
    "",
  ].join("\n");
}

export interface LoginItemsDeps {
  platform: NodeJS.Platform;
  env: NodeJS.ProcessEnv;
  name: string;
  /** The file Linux starts: the AppImage itself when the app runs from one. */
  executable: string;
  getLoginItemSettings: (options?: LoginItemSettingsOptions) => LoginItemSettings;
  setLoginItemSettings: (settings: Settings) => void;
}

/**
 * "Open at login", off until the person turns it on, through each platform's own mechanism: the
 * login items macOS lists in System Settings, the Run key Windows lists in Startup apps, and an
 * XDG autostart entry on Linux.
 */
export function createOpenAtLogin(deps: LoginItemsDeps) {
  const windowsArgs = { args: [BACKGROUND_ARGUMENT] };
  async function get(): Promise<boolean> {
    if (deps.platform === "linux") {
      const found = await stat(autostartFile(deps.env)).catch((error: NodeJS.ErrnoException) => {
        if (error.code === "ENOENT") return null;
        throw error;
      });
      return found !== null;
    }
    return deps.getLoginItemSettings(deps.platform === "win32" ? windowsArgs : undefined)
      .openAtLogin;
  }
  async function set(open: boolean): Promise<boolean> {
    if (deps.platform === "linux") {
      const file = autostartFile(deps.env);
      if (open) {
        await mkdir(path.dirname(file), { recursive: true });
        await writeFile(file, autostartEntry(deps), "utf8");
      } else await rm(file, { force: true });
    } else if (deps.platform === "win32") {
      deps.setLoginItemSettings({ openAtLogin: open, ...windowsArgs });
    } else deps.setLoginItemSettings({ openAtLogin: open });
    return get();
  }
  return { get, set };
}

/** Started by the system at login: the app then runs in the background until opened. */
export function launchedAtLogin(
  platform: NodeJS.Platform,
  argv: readonly string[],
  wasOpenedAtLogin: () => boolean,
): boolean {
  if (platform === "darwin") return wasOpenedAtLogin();
  return argv.includes(BACKGROUND_ARGUMENT);
}
