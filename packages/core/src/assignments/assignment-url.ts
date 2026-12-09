/**
 * Only http(s) links become a button: a link the platform gave could in theory be a
 * `javascript:` address, which must never run in the app.
 */
export function safeAssignmentUrl(url: string | null): string | null {
  if (!url) return null;
  try {
    const parsed = new URL(url);
    return parsed.protocol === "https:" || parsed.protocol === "http:" ? parsed.href : null;
  } catch {
    return null;
  }
}
