import { isIP } from "node:net";

export interface RenderProxyOptions {
  /** The app runs as the development server, whose pages open its reload
   * socket at the same host and port before they start. */
  developmentReload?: boolean;
}

/** How a render's page reaches the network. */
export interface RenderPageRoad {
  proxyServer: string;
  proxyBypassList: string[];
}

/** The page's road leads to the relay. Chromium has an implicit loopback
 * bypass. Subtract it before admitting only the app's exact origin; a
 * different scheme, alias or port uses the relay.
 * Under the development server the same host and port is also admitted in its
 * WebSocket scheme, so the reload socket reaches the app and nothing else
 * changes: the relay still refuses every other loopback address. */
export function renderPageRoad(appOrigin: string, relayPort: number, options: RenderProxyOptions = {}): RenderPageRoad {
  const app = new URL(appOrigin);
  if (!["http:", "https:"].includes(app.protocol) || !isIP(app.hostname.replace(/^\[|\]$/g, ""))) {
    throw Error("The render app origin must have a literal address");
  }
  const port = app.port || (app.protocol === "https:" ? "443" : "80");
  const exact = `${app.protocol}//${app.hostname}:${port}`;
  // http: becomes ws: and https: becomes wss:, at the same host and port.
  const exceptions = options.developmentReload ? [exact, exact.replace(/^http/, "ws")] : [exact];
  return { proxyServer: `socks5://127.0.0.1:${relayPort}`, proxyBypassList: ["<-loopback>", ...exceptions] };
}

/** The browser's own road is closed. A browser asks for things no map does:
 * updates of its parts, the time, its maker's sign-in and search pages. Which
 * ones differs from version to version and from build to build, so they are
 * not listed: whatever is not the page's goes to a port nothing listens at.
 * A page that was not given its own road is on this one, and reaches nothing. */
export const RENDER_BROWSER_FLAGS = [
  "--proxy-server=socks5://127.0.0.1:1",
  "--proxy-bypass-list=<-loopback>",
  "--disable-quic",
  "--force-webrtc-ip-handling-policy=disable_non_proxied_udp",
  "--dns-prefetch-disable",
  // Fewer tries on the closed road, by the names Chromium 156 and 159 know.
  "--disable-background-networking",
  "--disable-component-update",
  "--disable-features=NetworkTimeServiceQuerying,PreconnectToSearch,AimEnabled",
];
