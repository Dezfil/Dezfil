import type { Browser, BrowserContext, Page } from "@playwright/test";
import { DEFAULT_HOST, type BuiltInstance } from "../test-support/basemap-instance";
import { LOCAL_HOSTNAMES } from "./support";

/** Every request a browser context made, pages and their workers alike, in order. */
export interface Watch {
  readonly all: readonly string[];
  /** The requests to the built-in basemaps' default host. */
  defaultHost(): string[];
  /** The requests off this machine, whatever the host. */
  outside(): string[];
}

/**
 * A browser context on the instance, signed in with `cookie` or a stranger
 * without one, with every request it makes recorded. Nothing it asks for
 * leaves the machine: the default host's styles are answered here, each an
 * empty style, and every other outside host is refused. The watch is this
 * context's alone, so one journey may expect the default host and the next
 * may not. A `frame` smaller than a desktop's gets the page a phone gets.
 */
export async function watched(browser: Browser, instance: BuiltInstance, options: { cookie?: string; theme?: "light" | "dark"; frame?: { width: number; height: number } } = {}): Promise<{ context: BrowserContext; page: Page; watch: Watch }> {
  const context = await browser.newContext({ baseURL: instance.base, storageState: { cookies: [], origins: [] }, viewport: options.frame ?? { width: 1280, height: 800 }, extraHTTPHeaders: { origin: instance.base } });
  if (options.cookie) {
    const [name, ...value] = options.cookie.split("=");
    await context.addCookies([{ name, value: value.join("="), url: instance.base, httpOnly: true, sameSite: "Lax" }]);
  }
  if (options.theme) await context.addInitScript((theme) => { localStorage.setItem("dezfil-theme", theme); }, options.theme);
  const all: string[] = [];
  context.on("request", (request) => { all.push(request.url()); });
  await context.route((url) => /^https?:$/.test(url.protocol) && !LOCAL_HOSTNAMES.has(url.hostname), (route) => {
    const url = new URL(route.request().url());
    if (url.hostname !== DEFAULT_HOST) return route.abort();
    return route.fulfill({ status: 200, contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: JSON.stringify({ version: 8, sources: {}, layers: [] }) });
  });
  const outside = () => all.filter((url) => /^https?:/.test(url) && !LOCAL_HOSTNAMES.has(new URL(url).hostname));
  return { context, page: await context.newPage(), watch: { all, outside, defaultHost: () => outside().filter((url) => new URL(url).hostname === DEFAULT_HOST) } };
}
