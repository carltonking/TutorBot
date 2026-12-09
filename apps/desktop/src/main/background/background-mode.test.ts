import { EventEmitter } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { deferred } from "@rakazo/core/test-async";
import type { BrowserWindow, Session } from "electron";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { desktop } from "../desktop-state.js";
import { writeAlertTarget } from "./alert-target.js";

const mocks = vi.hoisted(() => {
  const { EventEmitter } = require("node:events") as typeof import("node:events");
  const app = Object.assign(new EventEmitter(), {
    name: "TutorBot",
    isPackaged: false,
    setBadgeCount: vi.fn(() => true),
    getLoginItemSettings: vi.fn(() => ({ openAtLogin: false, wasOpenedAtLogin: false })),
    setLoginItemSettings: vi.fn(),
  });
  type Shown = InstanceType<typeof EventEmitter> & {
    options: unknown;
    show: () => void;
    close: () => void;
  };
  const notifications: Shown[] = [];
  class Notification extends EventEmitter {
    static isSupported = () => true;
    show = vi.fn();
    close = vi.fn();
    constructor(public options: unknown) {
      super();
      notifications.push(this as unknown as Shown);
    }
  }
  return { app, Notification, notifications, frames: [] as unknown[] };
});

vi.mock("electron", () => ({ app: mocks.app, Notification: mocks.Notification }));
vi.mock("../ipc/ipc.js", () => ({ handleIpc: vi.fn() }));
vi.mock("../system/monitoring.js", () => ({ reportDesktopError: vi.fn() }));
vi.mock("./tray.js", () => ({ needsTray: () => false, startTray: () => false }));
vi.mock("./alert-stream.js", () => ({
  followAlertStream: async function* (
    _session: unknown,
    _target: unknown,
    _headers: unknown,
    signal: AbortSignal,
  ) {
    yield* mocks.frames;
    const closed = deferred();
    signal.addEventListener("abort", () => closed.resolve(), { once: true });
    await closed.promise;
  },
}));

const { startBackgroundMode } = await import("./background-mode.js");

const alert = {
  kind: "completion",
  title: "Calculus Tutor",
  body: "Reminder: PS 14 is due tomorrow at 11:59 PM.",
  spaceId: "space-1",
  botId: "bot-1",
  threadId: "thread-1",
  groupId: "group-1",
};
let userDataDir: string;
const sessionFor = vi.fn(async () => ({}) as Session);

async function start(openChat = vi.fn()) {
  await writeAlertTarget(userDataDir, {
    url: "https://tutor.example",
    spaceId: "space-1",
    sounds: false,
  });
  await startBackgroundMode({ userDataDir, sessionFor, reopen: vi.fn(), openChat });
  return openChat;
}

/** A window the app made, and the follow-up the main process runs once it is in place. */
function windowEvents() {
  const win = new EventEmitter();
  mocks.app.emit("browser-window-created", {}, win);
  vi.runOnlyPendingTimers();
  return {
    closed() {
      win.emit("closed");
      vi.runOnlyPendingTimers();
    },
  };
}

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["setImmediate"] });
  sessionFor.mockClear();
  userDataDir = await mkdtemp(path.join(tmpdir(), "rakazo-background-"));
  mocks.frames = [{ type: "alert", alert }];
  mocks.notifications.length = 0;
  desktop.currentTargetUrl = "https://tutor.example/";
  desktop.mainWindow = null;
});

afterEach(async () => {
  vi.useRealTimers();
  mocks.app.emit("before-quit");
  mocks.app.removeAllListeners();
  desktop.currentTargetUrl = null;
  desktop.mainWindow = null;
  await rm(userDataDir, { recursive: true, force: true });
});

describe("background mode", () => {
  it("shows an alert as a system notification once no app window is left", async () => {
    await start();
    windowEvents().closed();
    await vi.waitFor(() => expect(mocks.notifications).toHaveLength(1));
    expect(mocks.notifications[0]!.options).toEqual({
      title: alert.title,
      body: alert.body,
      silent: true,
    });
    expect(mocks.notifications[0]!.show).toHaveBeenCalledOnce();
    expect(mocks.app.setBadgeCount).toHaveBeenLastCalledWith(1);
  });

  it("leaves alerts to the app window's page while it exists", async () => {
    await start();
    desktop.mainWindow = { isDestroyed: () => false } as BrowserWindow;
    windowEvents();
    expect(sessionFor).not.toHaveBeenCalled();
  });

  it("opens the alert's chat when the notification is clicked", async () => {
    const openChat = await start();
    windowEvents().closed();
    await vi.waitFor(() => expect(mocks.notifications).toHaveLength(1));
    mocks.notifications[0]!.emit("click");
    expect(openChat).toHaveBeenCalledWith({
      botId: "bot-1",
      groupId: "group-1",
      search: "",
      hash: "",
    });
  });
});
