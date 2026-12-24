import { expect, it } from "vitest";
import { RENDER_BROWSER_FLAGS, renderPageRoad } from "./render-proxy";
it.each([
  ["http://127.0.0.1:3216", "http://127.0.0.1:3216"],
  ["https://[::1]", "https://[::1]:443"],
  ["http://127.0.0.1", "http://127.0.0.1:80"],
])("the exception is exact for %s", (origin, rule) => {
  expect(renderPageRoad(origin, 41733)).toEqual({ proxyServer: "socks5://127.0.0.1:41733", proxyBypassList: ["<-loopback>", rule] });
});
it("closes the browser's own road, loopback included", () => {
  expect(RENDER_BROWSER_FLAGS.filter(flag => flag.startsWith("--proxy-"))).toEqual(["--proxy-server=socks5://127.0.0.1:1", "--proxy-bypass-list=<-loopback>"]);
});
it.each([
  ["http://127.0.0.1:3216", ["http://127.0.0.1:3216", "ws://127.0.0.1:3216"]],
  ["https://[::1]", ["https://[::1]:443", "wss://[::1]:443"]],
  ["http://127.0.0.1", ["http://127.0.0.1:80", "ws://127.0.0.1:80"]],
])("under the development server the reload socket of %s bypasses at the same host and port, and nothing else", (origin, rules) => {
  // The relay stays the road for every other address, loopback included.
  expect(renderPageRoad(origin, 41733, { developmentReload: true })).toEqual({ proxyServer: "socks5://127.0.0.1:41733", proxyBypassList: ["<-loopback>", ...rules] });
});
it("adds no reload socket exception unless asked", () => {
  for (const options of [undefined, {}, { developmentReload: false }]) {
    expect(renderPageRoad("http://127.0.0.1:3216", 41733, options).proxyBypassList).toEqual(["<-loopback>", "http://127.0.0.1:3216"]);
  }
});
it("does not turn a named app origin into a hostname-wide exception", () => {
  expect(() => renderPageRoad("http://localhost:3216", 41733)).toThrow();
  expect(() => renderPageRoad("http://localhost:3216", 41733, { developmentReload: true })).toThrow();
});
