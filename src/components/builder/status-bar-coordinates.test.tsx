import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createStatusChannel, type MapStatus } from "@/lib/map-status";
import { HostElement, HostEvent, installDomHost } from "../testing/dom-host";
import { StatusBar } from "./StatusBar";

/**
 * The way to the copy button leads off the map, so the bar keeps the last
 * position the pointer had there.
 */
let host: ReturnType<typeof installDomHost>;
let root: ReturnType<typeof createRoot>;
const copied = vi.fn<(text: string) => Promise<void>>(async () => {});
const channel = createStatusChannel();
const at = (cursor: MapStatus["cursor"], zoom = 10): MapStatus => ({ cursor, zoom, bounds: [[13, 52], [14, 53]] });
const emit = (status: MapStatus) => act(async () => channel.emit(status));
const bar = () => host.document.querySelector("[data-status-bar]") as unknown as HTMLElement;
const button = () => bar().querySelector('[data-hint="Copy coordinates"]') as HTMLButtonElement;

beforeEach(async () => {
  host = installDomHost();
  // Room for every readout.
  const box = { left: 0, right: 100, top: 0, bottom: 32, width: 100, height: 32, x: 0, y: 0 };
  Object.defineProperties(HostElement.prototype, {
    getBoundingClientRect: { configurable: true, value: () => box }, clientWidth: { configurable: true, get: () => 1600 },
  });
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  Object.assign(host.window, { setTimeout, clearTimeout, getComputedStyle: () => ({}) });
  vi.stubGlobal("navigator", { clipboard: { writeText: copied } });
  copied.mockClear();
  const container = host.document.createElement("div");
  host.document.body.appendChild(container);
  root = createRoot(container as unknown as Element);
  await act(async () => root.render(<StatusBar channel={channel} />));
});
afterEach(() => {
  act(() => root.unmount());
  const laidOut = HostElement.prototype as unknown as Record<string, unknown>;
  delete laidOut.clientWidth;
  delete laidOut.getBoundingClientRect;
  host.uninstall();
  vi.unstubAllGlobals();
});

it("keeps the last position when the pointer leaves the map, and copies it on a click", async () => {
  await emit(at(null));
  expect(button().textContent).toContain("—");
  expect(button().disabled).toBe(true);

  await emit(at({ lng: 13.4, lat: 52.5 }));
  await emit(at({ lng: 13.41, lat: 52.51 }));
  await emit(at(null));
  // The map goes on moving without the pointer.
  await emit(at(null, 11));
  expect(button().textContent).toContain("13.41000, 52.51000");
  expect(button().disabled).toBe(false);
  await act(async () => { button().dispatchEvent(new HostEvent("click", { bubbles: true }) as unknown as Event); });
  expect(copied.mock.calls).toEqual([["13.41000, 52.51000"]]);
  expect(button().textContent).toContain("copied");

  await emit(at({ lng: 13.6, lat: 52.6 }));
  await emit(at(null));
  expect(bar().textContent).toContain("Zoom10.00");
  await act(async () => { button().dispatchEvent(new HostEvent("click", { bubbles: true }) as unknown as Event); });
  expect(copied.mock.lastCall).toEqual(["13.60000, 52.60000"]);
});
