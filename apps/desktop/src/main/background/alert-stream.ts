import type { Session } from "electron";
import type { AlertTarget } from "./background-alerts.js";

/**
 * The server's `notifications.subscribe` stream, read through the session that signed in to it,
 * so it acts as the same person in the same Space as the app window did. Requests go straight to
 * the server, past the app's own page protocol, with any headers the server setup requires.
 */
export async function followAlertStream(
  session: Pick<Session, "fetch">,
  target: AlertTarget,
  headers: Record<string, string>,
  signal: AbortSignal,
): Promise<AsyncIterable<unknown>> {
  // Loaded when the app first runs without a window, not at launch.
  const { RPCLink } = await import("@orpc/client/fetch");
  const link = new RPCLink({
    url: new URL("/rpc", target.url).href,
    headers: () => ({
      ...headers,
      ...(target.spaceId ? { "x-rakazo-space-id": target.spaceId } : {}),
    }),
    fetch: (request, init) =>
      session.fetch(request, { ...init, bypassCustomProtocolHandlers: true }),
  });
  return (await link.call(["notifications", "subscribe"], undefined, {
    signal,
    context: {},
  })) as AsyncIterable<unknown>;
}
