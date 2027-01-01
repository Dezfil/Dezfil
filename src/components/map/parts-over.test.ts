import { afterEach, beforeEach, expect, it } from "vitest";
import { installDomHost, type HostElement } from "../testing/dom-host";
import { partsOver } from "./parts-over";

/** What stands over a map, as a fit asks for it: in the map's own pixels, and
 * only what belongs to that map. */

let host: ReturnType<typeof installDomHost>;
beforeEach(() => { host = installDomHost(); });
afterEach(() => host.uninstall());

type Box = { left: number; top: number; right: number; bottom: number };
function add(into: HostElement, box: Box, attributes: string[] = []): HostElement {
  const el = host.document.createElement("div");
  for (const name of attributes) el.setAttribute(name, "");
  Object.assign(el, { offsetWidth: box.right - box.left, offsetHeight: box.bottom - box.top, getBoundingClientRect: () => box });
  into.appendChild(el);
  return el;
}
const of = (map: HostElement) => partsOver(map as unknown as HTMLElement);

/** The builder on a phone. */
const onAPhone = () => { host.document.body.setAttribute("data-builder-phone", "foot"); return host.document.body; };

it("is told in the map's own pixels", () => {
  const map = add(onAPhone(), { left: 0, top: 50, right: 390, bottom: 844 });
  add(host.document.body, { left: 12, top: 118, right: 56, bottom: 362 }, ["data-builder-buttons"]);
  add(host.document.body, { left: 184, top: 723, right: 382, bottom: 739 }, ["data-map-credit"]);
  expect(of(map)).toEqual([{ left: 12, top: 68, right: 56, bottom: 312 }, { left: 184, top: 673, right: 382, bottom: 689 }]);
});

it("is nothing in a wide window, where a fit is the view that everybody gets", () => {
  const map = add(host.document.body, { left: 0, top: 0, right: 1440, bottom: 900 });
  for (const part of ["data-builder-buttons", "data-time-dock", "data-map-credit"]) add(host.document.body, { left: 454, top: 78, right: 492, bottom: 380 }, [part]);
  expect(of(map)).toEqual([]);
});

it("is measured where it comes to rest, and glides on from where it was", () => {
  const map = add(onAPhone(), { left: 0, top: 0, right: 390, bottom: 844 });
  const strip = add(host.document.body, { left: 12, top: 601, right: 378, bottom: 713 }, ["data-time-dock"]);
  const glide = (target: HostElement, endTime: number) => ({ currentTime: 30, effect: { target, getComputedTiming: () => ({ endTime }) } });
  const rises = glide(strip, 300), elsewhere = glide(add(host.document.body, { left: 0, top: 0, right: 9, bottom: 9 }), 300), forEver = glide(strip, Infinity);
  Object.assign(host.document, { getAnimations: () => [rises, elsewhere, forEver] });
  Object.assign(strip, { getBoundingClientRect: () => { const top = rises.currentTime === 300 ? 601 : 690; return { left: 12, top, right: 378, bottom: top + 112 }; } });
  expect(of(map)).toEqual([{ left: 12, top: 601, right: 378, bottom: 713 }]);
  expect([rises, elsewhere, forEver].map(({ currentTime }) => currentTime)).toEqual([30, 30, 30]);
});

it("leaves out what is not drawn, and what stands over another map", () => {
  const map = add(onAPhone(), { left: 0, top: 0, right: 700, bottom: 600 });
  add(host.document.body, { left: 0, top: 0, right: 0, bottom: 0 }, ["data-builder-buttons"]);
  // A time strip that the card covers keeps its box and is not seen.
  Object.assign(add(host.document.body, { left: 12, top: 300, right: 378, bottom: 410 }, ["data-time-dock"]), { checkVisibility: () => false });
  // A published map shown over the builder, with buttons of its own.
  const preview = add(host.document.body, { left: 100, top: 100, right: 700, bottom: 500 }, ["data-published-view"]);
  const shown = add(preview, { left: 100, top: 100, right: 700, bottom: 500 });
  add(preview, { left: 116, top: 116, right: 154, bottom: 300 }, ["data-viewer-controls"]);
  expect(of(map)).toEqual([]);
  expect(of(shown)).toEqual([{ left: 16, top: 16, right: 54, bottom: 200 }]);
});
