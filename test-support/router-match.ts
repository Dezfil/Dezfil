import { unstable_doesMiddlewareMatch } from "next/experimental/testing/server";

/** Whether the router runs the front check (src/proxy.ts) for an address,
 * decided as the framework decides it, from the matcher it is given.
 * The router invokes the proxy if either spelling matches, in both server modes.
 * This helper reparses the decoded path as a URL, so an encoded ? or # inside a
 * segment can appear proxied here even though the router treats it as path text
 * and excludes it. No inventory row depends on that case; handler gates cover
 * either outcome. */
export function routerMatches(input: Parameters<typeof unstable_doesMiddlewareMatch>[0]): boolean {
  const pathname = new URL(input.url, "http://instance.test").pathname;
  let decoded = pathname;
  try { decoded = decodeURIComponent(pathname); } catch { /* Keep malformed escapes raw. */ }
  return unstable_doesMiddlewareMatch({ ...input, url: pathname })
    || unstable_doesMiddlewareMatch({ ...input, url: decoded });
}
