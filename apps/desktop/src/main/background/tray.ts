import { existsSync } from "node:fs";
import path from "node:path";
import type { MenuItemConstructorOptions } from "electron";
import { app, Menu, nativeImage, Tray } from "electron";
import { t } from "../i18n.js";
import { reportDesktopError } from "../system/monitoring.js";

let tray: Tray | null = null;
let openApp: () => void = () => undefined;

/** Windows and Linux have no dock to keep a windowless app visible; a tray icon does that. */
export function needsTray(platform: NodeJS.Platform): boolean {
  return platform === "win32" || platform === "linux";
}

export function trayMenuTemplate(
  name: string,
  open: () => void,
  quit: () => void,
): MenuItemConstructorOptions[] {
  return [
    { label: t("Open {name}", { name }), click: open },
    { type: "separator" },
    { label: t("Quit {name}", { name }), click: quit },
  ];
}

function trayIconFile(): string {
  return app.isPackaged
    ? path.join(process.resourcesPath, "app-icons", "default.png")
    : path.join(app.getAppPath(), "assets", "app-icons", "default.png");
}

/** Rebuilt with the app menu, so it follows the app's language. */
export function refreshTrayMenu() {
  if (tray === null || tray.isDestroyed()) return;
  tray.setContextMenu(
    Menu.buildFromTemplate(trayMenuTemplate(app.name, openApp, () => app.quit())),
  );
}

/**
 * The tray icon that keeps a windowless app reachable. False when the platform refused one, so
 * closing the window quits as before. Some Linux desktops (GNOME without an AppIndicator
 * extension) accept the icon but never draw it; launching the app again still opens it.
 */
export function startTray(open: () => void): boolean {
  openApp = open;
  if (tray !== null) return true;
  const file = trayIconFile();
  if (!existsSync(file)) return false;
  try {
    const icon = nativeImage.createFromPath(file).resize({ width: 16, height: 16 });
    tray = new Tray(icon);
  } catch (error) {
    reportDesktopError(error, "desktop.startup");
    return false;
  }
  tray.setToolTip(app.name);
  // Windows opens the app on a click; the menu stays on the right button.
  tray.on("click", () => openApp());
  refreshTrayMenu();
  return true;
}
