import type {
  BrowserActRequest,
  BrowserActResult,
  BrowserNavigateRequest,
  BrowserNavigateResult,
  BrowserPageHtmlResult,
  BrowserProvider,
  BrowserSnapshotNode,
  BrowserSnapshotResult,
} from "@rakazo/adapter-kit";

/** One recorded page: the markup a browser would hold, or the error page a site answered with. */
export type RecordedPage = {
  /** The page's markup. A JSON address holds the JSON text in a `<pre>`, as a browser shows it. */
  html: string;
  title?: string;
};

/**
 * Pages a fake school site serves, by address. An address is matched by its origin, path and
 * query parameters in any order; its fragment is ignored. Any address not listed answers with a
 * "not found" page, as a real site does.
 */
export type RecordedSiteOptions = {
  pages: Record<string, RecordedPage>;
};

/** What happened on the site, for the case's checks. */
export type RecordedSiteState = {
  /** Every address the browser opened, in order, as it was asked for. */
  visited: string[];
  /** Addresses whose markup a reader took with pageHtml, in order. */
  read: string[];
};

const NOT_FOUND = `<html><head><title>Not found</title></head><body><h1>404 Not found</h1><p>This page does not exist.</p></body></html>`;

/** An address without its fragment and with its query sorted, so equal pages match. */
export function recordedAddress(raw: string): string | undefined {
  if (!URL.canParse(raw.trim())) return undefined;
  const url = new URL(raw.trim());
  url.hash = "";
  url.searchParams.sort();
  return url.href;
}

/** The links on a page, in order, as (text, address) pairs. */
function linksIn(html: string): Array<{ name: string; href: string }> {
  const links: Array<{ name: string; href: string }> = [];
  for (const match of html.matchAll(/<a\b[^>]*?\bhref="([^"]*)"[^>]*>([\s\S]*?)<\/a>/gi)) {
    const name = (match[2] ?? "")
      .replace(/<[^>]*>/g, " ")
      .replace(/\s+/g, " ")
      .trim();
    links.push({ name, href: (match[1] ?? "").replace(/&amp;/g, "&") });
  }
  return links;
}

/** A page's visible text, one line per block, for the snapshot a bot reads. */
function textOf(html: string): string[] {
  const body = html
    .replace(/<(script|style|head)\b[\s\S]*?<\/\1>/gi, " ")
    .replace(/<\/(?:p|div|li|tr|h[1-6]|table|pre|section)>|<br\s*\/?>/gi, "\n");
  return body
    .replace(/<[^>]*>/g, " ")
    .split("\n")
    .map((line) => line.replace(/\s+/g, " ").trim())
    .filter(Boolean);
}

/**
 * A browser over recorded pages, already signed in: the smallest thing the Counselor's sync can
 * run against. It serves each page's markup to the page reader (`pageHtml`) and a text snapshot
 * with its links to the bot, and clicking a link opens its address. Nothing leaves the process.
 */
export class RecordedSite implements BrowserProvider {
  readonly state: RecordedSiteState = { visited: [], read: [] };
  private readonly pages = new Map<string, RecordedPage>();
  private current: { url: string; page: RecordedPage } | undefined;
  private elements: Array<BrowserSnapshotNode & { href: string }> = [];

  constructor(options: RecordedSiteOptions) {
    for (const [address, page] of Object.entries(options.pages)) {
      const key = recordedAddress(address);
      if (!key) throw new Error(`Recorded page address is not a URL: ${address}`);
      this.pages.set(key, page);
    }
  }

  describe() {
    return {
      id: "recorded-site",
      contractVersion: "1",
      adapterVersion: "0.1.0",
      capabilities: { page: true, refs: true, keyless: true },
    };
  }

  async navigate(
    _computer: unknown,
    request: BrowserNavigateRequest,
  ): Promise<BrowserNavigateResult> {
    const key = recordedAddress(request.url);
    if (!key) return { url: request.url, title: "", error: "Invalid URL" };
    this.state.visited.push(request.url.trim());
    const page = this.pages.get(key) ?? { html: NOT_FOUND };
    this.current = { url: new URL(request.url.trim()).href, page };
    return this.snapshot();
  }

  async snapshot(): Promise<BrowserSnapshotResult> {
    if (!this.current) return { url: "about:blank", title: "", tree: "", elements: [] };
    const { url, page } = this.current;
    this.elements = linksIn(page.html).map((link, index) => ({
      ref: `e${index + 1}`,
      role: "link",
      name: link.name,
      tag: "a",
      href: new URL(link.href, url).href,
    }));
    const tree = [
      ...textOf(page.html).map((line) => `- text ${JSON.stringify(line)}`),
      ...this.elements.map((el) => `- link ${JSON.stringify(el.name)} [${el.ref}] ${el.href}`),
    ].join("\n");
    return {
      url,
      title: page.title ?? /<title>([^<]*)<\/title>/i.exec(page.html)?.[1]?.trim() ?? "",
      tree,
      elements: this.elements.map(({ href: _href, ...node }) => node),
    };
  }

  async act(_computer: unknown, request: BrowserActRequest): Promise<BrowserActResult> {
    let completed = 0;
    for (const action of request.actions) {
      const target = this.elements.find((el) => el.ref === action.ref);
      if (action.kind !== "click" || !target) {
        return {
          ok: false,
          completed,
          error: `Nothing to ${action.kind} at ${action.ref ?? "that element"} on this page`,
          ...(await this.snapshot()),
        };
      }
      await this.navigate(undefined, { url: target.href });
      completed++;
    }
    return { ok: true, completed, ...(await this.snapshot()) };
  }

  async pageHtml(): Promise<BrowserPageHtmlResult> {
    if (!this.current) return { error: "No page is open" };
    this.state.read.push(this.current.url);
    return {
      url: this.current.url,
      title: this.current.page.title ?? "",
      html: this.current.page.html,
    };
  }
}
