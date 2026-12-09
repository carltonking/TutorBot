import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { LoginItemSettings } from "electron";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  autostartFile,
  BACKGROUND_ARGUMENT,
  createOpenAtLogin,
  launchedAtLogin,
} from "./open-at-login.js";

const dirs: string[] = [];
afterEach(async () => {
  await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

function loginItems(platform: NodeJS.Platform, env: NodeJS.ProcessEnv = {}) {
  let open = false;
  const setLoginItemSettings = vi.fn((settings: { openAtLogin?: boolean }) => {
    open = settings.openAtLogin === true;
  });
  const getLoginItemSettings = vi.fn(() => ({ openAtLogin: open }) as LoginItemSettings);
  const items = createOpenAtLogin({
    platform,
    env,
    name: "TutorBot",
    executable: "/opt/TutorBot.AppImage",
    getLoginItemSettings,
    setLoginItemSettings,
  });
  return { items, setLoginItemSettings, getLoginItemSettings };
}

describe("open at login", () => {
  it("is off until turned on, then registers the app as a macOS login item", async () => {
    const { items, setLoginItemSettings } = loginItems("darwin");
    await expect(items.get()).resolves.toBe(false);
    await expect(items.set(true)).resolves.toBe(true);
    expect(setLoginItemSettings).toHaveBeenCalledWith({ openAtLogin: true });
  });

  it("starts Windows in the background and reads the entry with the same argument", async () => {
    const { items, setLoginItemSettings, getLoginItemSettings } = loginItems("win32");
    await expect(items.set(true)).resolves.toBe(true);
    expect(setLoginItemSettings).toHaveBeenCalledWith({
      openAtLogin: true,
      args: [BACKGROUND_ARGUMENT],
    });
    expect(getLoginItemSettings).toHaveBeenLastCalledWith({ args: [BACKGROUND_ARGUMENT] });
  });

  it("writes and removes an XDG autostart entry on Linux", async () => {
    const config = await mkdtemp(path.join(tmpdir(), "rakazo-autostart-"));
    dirs.push(config);
    const env = { XDG_CONFIG_HOME: config };
    const { items } = loginItems("linux", env);
    await expect(items.set(true)).resolves.toBe(true);
    const entry = await readFile(autostartFile(env), "utf8");
    expect(entry).toContain(`Exec="/opt/TutorBot.AppImage" "${BACKGROUND_ARGUMENT}"`);
    await expect(items.set(false)).resolves.toBe(false);
    await expect(items.get()).resolves.toBe(false);
  });

  it("ignores a relative XDG_CONFIG_HOME, as the spec says", () => {
    expect(autostartFile({ XDG_CONFIG_HOME: "relative" }, "/home/student")).toBe(
      "/home/student/.config/autostart/rakazo-desktop.desktop",
    );
  });

  it("knows a login launch by the argument on Windows and Linux, and by macOS's own flag", () => {
    expect(launchedAtLogin("win32", ["TutorBot.exe", BACKGROUND_ARGUMENT], () => false)).toBe(true);
    expect(launchedAtLogin("linux", ["TutorBot"], () => true)).toBe(false);
    expect(launchedAtLogin("darwin", [BACKGROUND_ARGUMENT], () => false)).toBe(false);
    expect(launchedAtLogin("darwin", [], () => true)).toBe(true);
  });
});
