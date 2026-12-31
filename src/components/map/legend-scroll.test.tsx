import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { LayerStyle } from "@/lib/style/style";
import { HostElement, installDomHost } from "../testing/dom-host";
import { LegendPanel } from "./LegendPanel";

/** A legend higher than its room scrolls inside itself. Nothing in it takes
 * the keyboard on a published page, so it does itself, and only then. */

vi.mock("./legend-fit", () => ({ fitLegendWidth: () => null, LEGEND_MIN_WIDTH: 180, LEGEND_MAX_WIDTH: 240 }));

const STYLE: LayerStyle = { fill: { type: "constant", color: { r: 18, g: 147, b: 154, a: 1 } }, fillOpacity: 0.72,
  stroke: { r: 12, g: 16, b: 24, a: 1 }, strokeOpacity: 0.85, strokeWidth: 0, pointRadius: 3, opacity: 1 };
const proto = HostElement.prototype as unknown as { scrollHeight?: number; clientHeight?: number };
let host: ReturnType<typeof installDomHost>, root: ReturnType<typeof createRoot>, room = 400, resized = () => {};
beforeEach(() => {
  vi.stubGlobal("ResizeObserver", class { constructor(heard: () => void) { resized = heard; } observe() {} disconnect() {} });
  Object.defineProperty(proto, "scrollHeight", { configurable: true, get: () => 300 });
  Object.defineProperty(proto, "clientHeight", { configurable: true, get: () => Math.min(300, room) });
  host = installDomHost();
  root = createRoot(host.document.body as unknown as Element);
});
afterEach(() => { act(() => root.unmount()); host.uninstall(); vi.unstubAllGlobals(); delete proto.scrollHeight; delete proto.clientHeight; });

it("takes the keyboard's focus only while it is higher than its room", () => {
  room = 400;
  act(() => root.render(<LegendPanel layers={[{ id: "stops", name: "Stops", style: STYLE, visible: true }]} />));
  const panel = host.document.querySelector("[data-map-legend]")!;
  expect(panel.hasAttribute("tabindex")).toBe(false);
  room = 120;
  act(() => resized());
  expect(panel.getAttribute("tabindex")).toBe("0");
  room = 400;
  act(() => resized());
  expect(panel.hasAttribute("tabindex")).toBe(false);
});
