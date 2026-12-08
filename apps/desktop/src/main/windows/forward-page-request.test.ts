import { EventEmitter } from "node:events";
import { beforeEach, expect, it, vi } from "vitest";

/** A stand-in for Electron's net request: the test plays the server's answer through it. */
class FakeUpstream extends EventEmitter {
  headers = new Map<string, string>();
  setHeader(name: string, value: string) {
    this.headers.set(name, value);
  }
  abort = vi.fn();
  end = vi.fn();
}

const net = vi.hoisted(() => ({ request: vi.fn() }));
vi.mock("electron", () => ({ net }));

import type { Session } from "electron";
import { forwardPageRequest } from "./forward-page-request.js";

let upstream: FakeUpstream;
beforeEach(() => {
  upstream = new FakeUpstream();
  net.request.mockReset().mockReturnValue(upstream);
});

/** Answers the forwarded request with a status, headers and body chunks. */
function answer(status: number, headers: Record<string, string>, ...chunks: string[]) {
  const response = new EventEmitter() as EventEmitter & {
    statusCode: number;
    headers: Record<string, string>;
  };
  response.statusCode = status;
  response.headers = headers;
  upstream.emit("response", response);
  for (const chunk of chunks) response.emit("data", Buffer.from(chunk));
  response.emit("end");
}

const page = (headers: Record<string, string> = {}) =>
  new Request("http://app.test/chat", { headers: { accept: "text/html", ...headers } });

it("hands a sign-in redirect back to the page instead of following it", async () => {
  const forwarded = forwardPageRequest({} as Session, page(), new Headers({ accept: "text/html" }));
  upstream.emit("redirect", 302, "GET", "http://app.test/signed-in", {
    "set-cookie": ["a=1", "b=2"],
  });
  const response = await forwarded;
  expect(response.status).toBe(302);
  expect(response.headers.get("location")).toBe("http://app.test/signed-in");
  expect(response.headers.getSetCookie()).toEqual(["a=1", "b=2"]);
  expect(upstream.abort).toHaveBeenCalled();
});

it("answers a reload the server says is unchanged (304) instead of throwing", async () => {
  // A reload sends the cached copy's tag; the server answers 304 with no body. Building a
  // Response with any body, even an empty one, for such a status throws.
  for (const status of [204, 304]) {
    upstream = new FakeUpstream();
    net.request.mockReturnValue(upstream);
    const headers = new Headers({ accept: "text/html", "if-none-match": '"v1"' });
    const forwarded = forwardPageRequest({} as Session, page(), headers);
    answer(status, { etag: '"v1"' });
    const response = await forwarded;
    expect(response.status).toBe(status);
    expect(response.body).toBeNull();
    expect(upstream.headers.get("if-none-match")).toBe('"v1"');
  }
});

it("passes a page's body and headers through, but leaves out headers Electron sets itself", async () => {
  const headers = new Headers({ accept: "text/html", host: "app.test", cookie: "s=1" });
  const forwarded = forwardPageRequest({} as Session, page(), headers);
  answer(200, { "content-type": "text/html" }, "<html>", "</html>");
  const response = await forwarded;
  expect(await response.text()).toBe("<html></html>");
  expect(upstream.headers.has("host")).toBe(false);
  expect(upstream.headers.get("cookie")).toBe("s=1");
});

it("fails the load when the server connection breaks", async () => {
  const forwarded = forwardPageRequest({} as Session, page(), new Headers());
  upstream.emit("error", new Error("connection reset"));
  await expect(forwarded).rejects.toThrow("connection reset");
});
