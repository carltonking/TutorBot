import type { Session } from "electron";
import { net } from "electron";

/**
 * Forwards a page load to the server and hands a redirect back to the page instead of following
 * it. `session.fetch` follows redirects itself and cannot return one, so a page whose server
 * answer is a redirect (a sign-in callback) would show the final page's HTML at its own address,
 * where the app's router finds nothing.
 */
export function forwardPageRequest(
  targetSession: Session,
  request: Request,
  headers: Headers,
): Promise<Response> {
  return new Promise((resolve, reject) => {
    const upstream = net.request({
      method: request.method,
      url: request.url,
      session: targetSession,
      useSessionCookies: true,
      redirect: "manual",
      bypassCustomProtocolHandlers: true,
    });
    headers.forEach((value, name) => {
      // Electron sets these itself and refuses them from callers.
      if (name === "host" || name === "content-length" || name === "connection") return;
      upstream.setHeader(name, value);
    });
    upstream.on("redirect", (status, _method, location, responseHeaders) => {
      const redirect = responseHeadersOf(responseHeaders);
      redirect.set("location", location);
      upstream.abort();
      resolve(new Response(null, { status, headers: redirect }));
    });
    upstream.on("response", (response) => {
      const chunks: Buffer[] = [];
      response.on("data", (chunk) => chunks.push(chunk));
      response.on("error", reject);
      response.on("end", () => {
        resolve(
          new Response(request.method === "HEAD" ? null : Buffer.concat(chunks), {
            status: response.statusCode,
            headers: responseHeadersOf(response.headers),
          }),
        );
      });
    });
    upstream.on("error", reject);
    upstream.end();
  });
}

function responseHeadersOf(source: Record<string, string | string[]>): Headers {
  const headers = new Headers();
  for (const [name, value] of Object.entries(source)) {
    for (const item of Array.isArray(value) ? value : [value]) headers.append(name, item);
  }
  return headers;
}
