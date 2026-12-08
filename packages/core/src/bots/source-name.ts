import { stripDirectionalControls } from "../messages/text-safety.js";

/**
 * The name a course file is stored under: no path separators or control characters, runs of
 * spaces as one, and no invisible marks that reorder text (the database drops those from every
 * name). The server stores exactly this, so an app that compares names it computed itself (a
 * linked folder matching its files to the bot's sources) must clean them the same way first.
 */
export function sanitizeSourceName(name: string): string {
  return (
    stripDirectionalControls(name)
      .replace(/[\p{Cc}/\\]+/gu, " ")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 255)
      .trim() || "Untitled"
  );
}
