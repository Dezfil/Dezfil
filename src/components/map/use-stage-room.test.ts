import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { HostElement, installDomHost } from "../testing/dom-host";
import { createStageRoom, type StageGiven, type StageRoom } from "./use-stage-room";

/** The parts of a builder's map in a window 1280 × 720, as elements of the
 * sizes a browser gives them. Where each belongs `stage-room.test.ts` holds;
 * here, that the places arrive on the elements and leave with the parts. */

let host: ReturnType<typeof installDomHost>, frames: (() => void)[], room: StageRoom;
beforeEach(() => {
  host = installDomHost();
  frames = [];
  vi.stubGlobal("requestAnimationFrame", (fn: () => void) => frames.push(fn));
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
  room = createStageRoom();
});
afterEach(() => { host.uninstall(); vi.unstubAllGlobals(); });

const nextFrame = () => { for (const fn of frames.splice(0)) fn(); };
const part = (width: number, height: number, mark = "", inside: HostElement[] = []) => {
  const el = Object.assign(host.document.createElement("div"), { offsetWidth: width, offsetHeight: height, getBoundingClientRect: () => ({ left: 0, top: 0, right: width, bottom: height, width, height }) });
  if (mark) el.setAttribute(mark, "");
  for (const child of inside) el.appendChild(child);
  return el;
};
const hold = (name: Parameters<StageRoom["hold"]>[0], el: HostElement) => room.hold(name)(el as unknown as HTMLElement) as () => void;
const builder: StageGiven = { page: "builder", corner: "bottom-left", pill: true };

function stand() {
  const parts = {
    stage: part(828, 644),
    buttons: part(38, 346, "", [part(38, 346, "", Array.from({ length: 8 }, () => part(38, 38)))]),
    legend: part(214, 223, "", [part(214, 223, "data-map-legend")]),
    cards: part(248, 602, "", [part(248, 723, "data-widget-stack")]),
    strip: part(680, 112),
    credit: part(198, 17),
  };
  const letGo = Object.fromEntries(Object.entries(parts).map(([name, el]) => [name, hold(name as keyof typeof parts, el)]));
  return { ...parts, panel: parts.legend.children[0], letGo };
}
const styles = ({ style }: HostElement, ...names: string[]) => names.map((name) => style[name]);

it("puts each part where it belongs, and tells who waits for it", () => {
  const parts = stand(), placed = vi.fn();
  room.onPlaced(placed);
  room.give(builder);
  expect(styles(parts.legend, "left", "right", "top", "bottom")).toEqual(["62px", "auto", "auto", "182px"]);
  expect(styles(parts.strip, "left", "right", "bottom")).toEqual(["16px", "280px", "60px"]);
  expect(styles(parts.cards, "top", "maxHeight")).toEqual(["16px", "calc(100% - 58px)"]);
  expect(parts.credit.style.bottom).toBe("12px");
  expect(parts.stage.style["--pill-width"]).toBe("calc(100% - 296px)");
  expect(parts.buttons.hasAttribute("data-button-rows")).toBe(false);
  expect(placed).toHaveBeenCalledTimes(1);
});

it("places them again when one has gone", () => {
  const parts = stand();
  room.give(builder);
  parts.letGo.cards();
  parts.letGo.strip();
  nextFrame();
  // Alone with the buttons, the legend is back on the ground at the edge.
  expect(styles(parts.legend, "left", "bottom")).toEqual(["16px", "16px"]);
  expect(parts.stage.style["--pill-width"]).toBe("");
});

it("lets a legend higher than its room scroll, and measures it without what holds it", () => {
  const parts = stand();
  Object.assign(parts.panel, { offsetHeight: 900 });
  room.give(builder);
  expect(parts.panel.style.maxHeight).toBe("446px");
  expect(parts.panel.hasAttribute("data-scrolls")).toBe(true);
  Object.assign(parts.panel, { offsetHeight: 100 });
  room.give(builder);
  expect(parts.panel.style.maxHeight).toBe("");
  expect(parts.panel.hasAttribute("data-scrolls")).toBe(false);
});

it("gives a legend in a right corner the width of the widgets", () => {
  const parts = stand();
  room.give({ ...builder, corner: "top-right" });
  expect(styles(parts.legend, "left", "right", "top", "bottom")).toEqual(["auto", "16px", "16px", "auto"]);
  expect(parts.panel.style.minWidth).toBe("248px");
  expect(parts.cards.style.top).toBe("249px");
});

it("hands every part back to its stylesheet where the page places them itself", () => {
  const parts = stand();
  Object.assign(parts.stage, { offsetHeight: 400 });
  room.give(builder);
  expect(parts.buttons.getAttribute("data-button-rows")).toBe("4");
  room.give(null);
  expect(parts.buttons.hasAttribute("data-button-rows")).toBe(false);
  for (const el of [parts.legend, parts.strip, parts.cards, parts.credit]) expect(styles(el, "left", "right", "top", "bottom", "maxHeight").filter(Boolean)).toEqual([]);
  // And nothing places them again.
  parts.letGo.strip();
  expect(frames).toEqual([]);
});
