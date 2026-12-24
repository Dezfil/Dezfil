import { createHash } from "node:crypto";
import { createServer } from "node:http";
import type { Socket } from "node:net";
import puppeteer from "puppeteer-core";
import { expect, it, vi } from "vitest";
import { startRenderRelay } from "./render-relay";
import { RENDER_BROWSER_FLAGS, renderPageRoad, type RenderProxyOptions } from "./render-proxy";
import { RelaySockets } from "./test-support/relay";

const launch = (args: string[]) => puppeteer.launch({ executablePath: process.env.DEZFIL_CHROMIUM_PATH ?? "/usr/bin/chromium", headless: true,
  args: ["--no-sandbox", "--disable-dev-shm-usage", ...args] });
type Browser = Awaited<ReturnType<typeof launch>>;
/** The page as the driver opens it, on its own road. */
const pageOn = async (browser: Browser, origin: string, relayPort: number, options?: RenderProxyOptions) =>
  (await browser.createBrowserContext(renderPageRoad(origin, relayPort, options))).newPage();

// Scripted browser seam: page admission is intentionally absent so it cannot
// conceal an overly broad Chromium bypass. No certificate bypass is used.
it.skipIf(process.env.DEZFIL_RELAY_BROWSER !== "1")("the shipped browser bypasses only the exact app origin", async () => {
  vi.stubEnv("DEZFIL_EGRESS_ALLOWLIST", "");
  const network = new RelaySockets(), appSockets = new Set<Socket>();
  let appContacts = 0;
  const app = createServer((_request, response) => {
    response.writeHead(200, { "content-type": "text/html", "access-control-allow-origin": "*" });
    response.end('<!doctype html><link rel="icon" href="data:,"><p>exact app origin</p>');
  });
  app.on("connection", socket => { appContacts++; appSockets.add(socket); socket.once("close", () => appSockets.delete(socket)); });
  let browser: Browser | undefined;
  const relays: Awaited<ReturnType<typeof startRenderRelay>>[] = [];
  try {
    await new Promise<void>((resolve, reject) => { app.once("error", reject); app.listen(0, "127.0.0.1", resolve); });
    const port = (app.address() as { port: number }).port, origin = `http://127.0.0.1:${port}`;
    const other = await network.target(); await network.live(other);
    for (const target of [`https://127.0.0.1:${port}/wrong-scheme`, `http://localhost:${port}/alias`, `http://127.0.0.1:${other.port}/other-port`, "http://10.0.0.1/private-range"]) {
      const relay = await startRenderRelay({ deadline: Date.now() + 20_000, requestBoundMs: 5_000 }); relays.push(relay);
      browser = await launch(RENDER_BROWSER_FLAGS);
      const page = await pageOn(browser, origin, relay.port);
      const failed: { url: string; error: string | undefined }[] = [];
      page.on("requestfailed", request => failed.push({ url: request.url(), error: request.failure()?.errorText }));
      await page.goto(origin); expect(await page.evaluate(() => document.body.textContent)).toContain("exact app origin");
      expect(appContacts).toBeGreaterThan(0); const before = appContacts;
      await page.evaluate(async url => { await fetch(url).catch(() => {}); }, target);
      expect(relay.refused, target).toBe(true);
      expect(failed).toContainEqual({ url: target, error: "net::ERR_SOCKS_CONNECTION_FAILED" });
      expect(appContacts, target).toBe(before); expect(other.contacts, target).toBe(0);
      console.info(JSON.stringify({ label: "confirmed", stimulus: "scripted page without admission", target, appContactsBefore: before, appContactsAfter: appContacts, otherContacts: other.contacts, failed }));
      relay.close(); await browser.close(); browser = undefined;
    }
  } finally {
    for (const relay of relays) relay.close();
    await browser?.close();
    for (const socket of appSockets) socket.destroy();
    await new Promise<void>(resolve => app.close(() => resolve()));
    await network.close(); vi.unstubAllEnvs();
  }
});

// The other half of the arrangement: whatever is not given the page's road, as
// a browser's own requests are not, reaches nothing at all. A page without a
// context of its own stands for them, and asks for what is nearest: the app.
it.skipIf(process.env.DEZFIL_RELAY_BROWSER !== "1")("the browser's own road leads nowhere, not even to the app", async () => {
  let appContacts = 0;
  const app = createServer((_request, response) => { response.writeHead(200, { "content-type": "text/html" }); response.end("<p>exact app origin</p>"); });
  app.on("connection", () => { appContacts++; });
  let browser: Browser | undefined;
  try {
    await new Promise<void>((resolve, reject) => { app.once("error", reject); app.listen(0, "127.0.0.1", resolve); });
    const origin = `http://127.0.0.1:${(app.address() as { port: number }).port}`;
    expect(await (await fetch(origin)).text(), "the app answers").toContain("exact app origin");
    const before = appContacts;
    browser = await launch(RENDER_BROWSER_FLAGS);
    const page = await browser.newPage();
    const outcome = await page.goto(origin).then(() => "loaded", (error: Error) => error.message);
    const observed = { outcome, contacts: appContacts - before };
    console.info(JSON.stringify({ label: "confirmed", stimulus: "a page on the browser's own road", ...observed }));
    expect(observed).toEqual({ outcome: `net::ERR_PROXY_CONNECTION_FAILED at ${origin}`, contacts: 0 });
  } finally {
    await browser?.close();
    app.closeAllConnections();
    await new Promise<void>(resolve => app.close(() => resolve()));
  }
});

// The development server's pages open its reload socket at the app's host and
// port. With the development option that socket reaches the app directly; the
// same socket without it, and any other scheme, alias or port with it, goes to
// the relay, which refuses loopback.
it.skipIf(process.env.DEZFIL_RELAY_BROWSER !== "1")("the development reload socket bypasses only at the exact app host and port", async () => {
  vi.stubEnv("DEZFIL_EGRESS_ALLOWLIST", "");
  const network = new RelaySockets(), appSockets = new Set<Socket>();
  let upgrades = 0;
  const app = createServer((_request, response) => {
    response.writeHead(200, { "content-type": "text/html" });
    response.end('<!doctype html><link rel="icon" href="data:,"><p>exact app origin</p>');
  });
  app.on("connection", socket => { appSockets.add(socket); socket.once("close", () => appSockets.delete(socket)); });
  app.on("upgrade", (request, socket) => {
    upgrades++;
    const accept = createHash("sha1").update(`${request.headers["sec-websocket-key"]}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest("base64");
    socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
  });
  let browser: Browser | undefined;
  const relays: Awaited<ReturnType<typeof startRenderRelay>>[] = [];
  try {
    await new Promise<void>((resolve, reject) => { app.once("error", reject); app.listen(0, "127.0.0.1", resolve); });
    const port = (app.address() as { port: number }).port, origin = `http://127.0.0.1:${port}`;
    const other = await network.target(); await network.live(other);
    const arms = [
      { developmentReload: true, target: `ws://127.0.0.1:${port}/_next/hmr`, direct: true },
      { developmentReload: false, target: `ws://127.0.0.1:${port}/_next/hmr`, direct: false },
      { developmentReload: true, target: `wss://127.0.0.1:${port}/wrong-scheme`, direct: false },
      { developmentReload: true, target: `ws://localhost:${port}/alias`, direct: false },
      { developmentReload: true, target: `ws://127.0.0.1:${other.port}/other-port`, direct: false },
    ];
    for (const arm of arms) {
      const relay = await startRenderRelay({ deadline: Date.now() + 20_000, requestBoundMs: 5_000 }); relays.push(relay);
      browser = await launch(RENDER_BROWSER_FLAGS);
      const page = await pageOn(browser, origin, relay.port, { developmentReload: arm.developmentReload });
      await page.goto(origin); expect(await page.evaluate(() => document.body.textContent)).toContain("exact app origin");
      const before = upgrades;
      const outcome = await page.evaluate(url => new Promise<string>(resolve => {
        const socket = new WebSocket(url);
        const bound = setTimeout(() => resolve("unsettled"), 5_000);
        socket.onopen = () => { clearTimeout(bound); socket.close(); resolve("open"); };
        socket.onerror = () => { clearTimeout(bound); resolve("error"); };
      }), arm.target);
      const observed = { arm, outcome, upgrades: upgrades - before, relayRefused: relay.refused, otherContacts: other.contacts };
      expect(observed, arm.target).toEqual({ arm, outcome: arm.direct ? "open" : "error", upgrades: arm.direct ? 1 : 0,
        relayRefused: !arm.direct, otherContacts: 0 });
      console.info(JSON.stringify({ label: "confirmed", stimulus: "scripted page socket without admission", ...observed }));
      relay.close(); await browser.close(); browser = undefined;
    }
  } finally {
    for (const relay of relays) relay.close();
    await browser?.close();
    for (const socket of appSockets) socket.destroy();
    await new Promise<void>(resolve => app.close(() => resolve()));
    await network.close(); vi.unstubAllEnvs();
  }
});

// A browser asks for things no map does: updates of its parts, the time, its
// maker's sign-in and search pages. The relay would let them through as any
// public host, so only the page is on its road. The same browser is first put
// on that road whole: one that then asks for nothing of its own, as the
// headless shell does, proves nothing here. Its updater looks after a minute,
// and its own switch brings that forward. Every name is refused and counted; a
// literal address is not counted.
it.skipIf(process.env.DEZFIL_RELAY_BROWSER !== "1")("the relay is asked for the page's own hosts and for nothing of the browser's", async () => {
  const app = createServer((_request, response) => {
    response.writeHead(200, { "content-type": "text/html" });
    response.end('<!doctype html><link rel="icon" href="data:,"><p>exact app origin</p>');
  });
  let browser: Browser | undefined;
  let relay: Awaited<ReturnType<typeof startRenderRelay>> | undefined;
  try {
    await new Promise<void>((resolve, reject) => { app.once("error", reject); app.listen(0, "127.0.0.1", resolve); });
    const origin = `http://127.0.0.1:${(app.address() as { port: number }).port}`;
    const names = async (whole: boolean) => {
      const asked = new Set<string>();
      relay = await startRenderRelay({ deadline: Date.now() + 60_000, requestBoundMs: 5_000,
        resolve: async host => { asked.add(host); throw Error("refused by the test"); } });
      const road = renderPageRoad(origin, relay.port), early = "--component-updater=fast-update";
      browser = await launch(whole ? [`--proxy-server=${road.proxyServer}`, `--proxy-bypass-list=${road.proxyBypassList.join(";")}`, early]
        : [...RENDER_BROWSER_FLAGS, early]);
      const page = whole ? await browser.newPage() : await pageOn(browser, origin, relay.port);
      await page.goto(origin);
      const ask = (host: string) => page.evaluate(async url => { await fetch(url).catch(() => {}); }, `https://${host}/0/0/0.pbf`);
      await ask("first.example.org");
      await new Promise(resolve => setTimeout(resolve, 15_000));
      // The relay was still counting at the end.
      await ask("last.example.org");
      relay.close(); await browser.close(); browser = undefined;
      return [...asked];
    };
    const whole = await names(true);
    console.info(JSON.stringify({ label: "confirmed", stimulus: "the browser whole on the relay's road", asked: whole }));
    expect(whole.length, "this browser asks for nothing of its own, so it proves nothing here: run the case on a full Chromium").toBeGreaterThan(2);
    expect(await names(false)).toEqual(["first.example.org", "last.example.org"]);
  } finally {
    relay?.close();
    await browser?.close();
    app.closeAllConnections();
    await new Promise<void>(resolve => app.close(() => resolve()));
  }
}, 90_000);
