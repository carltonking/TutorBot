import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import type { AlertTarget } from "./background-alerts.js";

const FILE = "background-alerts.json";
const SPACE_ID = /^[A-Za-z0-9_-]{1,200}$/;

/** What the app window's page last reported, checked like any input from a page or a file. */
export function parseAlertTarget(value: unknown): AlertTarget | null {
  if (typeof value !== "object" || value === null) return null;
  const { url, spaceId, sounds } = value as Record<string, unknown>;
  const origin = typeof url === "string" ? URL.parse(url) : null;
  if (origin === null || (origin.protocol !== "http:" && origin.protocol !== "https:")) return null;
  if (spaceId !== null && !(typeof spaceId === "string" && SPACE_ID.test(spaceId))) return null;
  return { url: origin.origin, spaceId, sounds: sounds === true };
}

/** Kept for a launch at login, which follows alerts before any page has reported. */
export async function readAlertTarget(userDataDir: string): Promise<AlertTarget | null> {
  try {
    return parseAlertTarget(JSON.parse(await readFile(path.join(userDataDir, FILE), "utf8")));
  } catch {
    return null;
  }
}

export async function writeAlertTarget(userDataDir: string, target: AlertTarget): Promise<void> {
  await writeFile(path.join(userDataDir, FILE), JSON.stringify(target), "utf8");
}
