import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { cssRules } from "../testing/css-rules";
import { HostElement, HostEvent, installDomHost } from "../testing/dom-host";
import { createStageRoom, useStageGiven, type StageGiven, type StageRoom } from "./use-stage-room";

/** The parts of a builder's map in a window 1280 × 720, as elements of the
 * sizes a browser gives them. Where each belongs `stage-room.test.ts` holds;
 * here, that the places arrive on the elements and leave with the parts. */

let host: ReturnType<typeof installDomHost>, frames: (() => void)[], observers: (() => void)[], watched: Map<unknown, () => void>, room: StageRoom;
beforeEach(() => {
  host = installDomHost();
  frames = [];
  observers = [];
  watched = new Map();
  vi.stubGlobal("requestAnimationFrame", (fn: () => void) => frames.push(fn));
  vi.stubGlobal("ResizeObserver", class { constructor(private heard: () => void) { observers.push(heard); } observe(el: unknown) { watched.set(el, this.heard); } disconnect() {} });
  room = createStageRoom();
});
afterEach(() => { host.uninstall(); vi.unstubAllGlobals(); });

/** The browser says that a part has another size. */
const resized = () => { observers.at(-1)!(); nextFrame(); };
const nextFrame = () => { for (const fn of frames.splice(0)) fn(); };
const part = (width: number, height: number, mark = "", inside: HostElement[] = []) => {
  const el = Object.assign(host.document.createElement("div"), { offsetWidth: width, offsetHeight: height, scrollTop: 0, scrollHeight: height, clientHeight: height, getBoundingClientRect: () => ({ left: 0, top: 0, right: width, bottom: height, width, height }) });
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
  expect(parts.stage.style["--pill-width"]).toBe("532px");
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
  resized();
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

it("places nothing again while the map is turned, which draws the page at every frame", () => {
  stand();
  const placed = vi.fn(), root = createRoot(host.document.body as unknown as Element);
  room.onPlaced(placed);
  const Page = ({ bearing, corner = "bottom-left" }: { bearing: number; corner?: StageGiven["corner"] }) => {
    useStageGiven(room, { page: "builder", corner, pill: true, panes: { left: false, right: false, over: false }, fullScreen: () => ({ left: 16, top: 90 }) });
    return createElement("i", { "data-bearing": bearing });
  };
  for (let bearing = 0; bearing < 60; bearing += 1) act(() => root.render(createElement(Page, { bearing })));
  expect(host.document.querySelector("[data-bearing]")!.getAttribute("data-bearing")).toBe("59");
  nextFrame();
  // Once for the page, and once because the parts had just come.
  expect(placed.mock.calls.length).toBeLessThanOrEqual(2);
  const before = placed.mock.calls.length;
  act(() => root.render(createElement(Page, { bearing: 60, corner: "top-right" })));
  expect(placed).toHaveBeenCalledTimes(before + 1);
  act(() => root.unmount());
});

it("places them again for each fact that changed, and at once for a part that came with it", () => {
  const parts = stand(), placed = vi.fn();
  room.give(builder);
  nextFrame();
  room.onPlaced(placed);
  const given: StageGiven[] = [
    { ...builder, pill: false }, { ...builder, page: "reader" }, { ...builder, panes: { left: true, right: false, over: true } }, { ...builder, panes: { left: true, right: false, over: false } },
    { ...builder, fullScreen: () => ({ left: 16, top: 90 }) }, { ...builder, fullScreen: () => ({ left: 380, top: 90 }) }, builder,
  ];
  for (const [i, facts] of given.entries()) { room.give(facts); room.give({ ...facts }); expect(placed, `fact ${i}`).toHaveBeenCalledTimes(i + 1); }
  parts.letGo.legend();
  hold("legend", part(214, 223, "", [part(214, 223, "data-map-legend")]));
  room.give({ ...builder });
  expect(placed).toHaveBeenCalledTimes(given.length + 1);
});

it("stands the bar for drawing under the head that floats over a full-screen map", () => {
  stand();
  const bar = part(432, 74);
  hold("draw", bar);
  room.give(builder);
  expect(bar.style.top).toBe("16px");
  room.give({ ...builder, fullScreen: () => ({ left: 380, top: 62 }) });
  expect(bar.style.top).toBe("62px");
});

it("goes to its last places at once while the stage is on its way into full screen and back", () => {
  const parts = stand(), bar = part(432, 74);
  hold("draw", bar);
  const [docked, full] = [{ width: 828, height: 644 }, { width: 1280, height: 720 }];
  const places = () => [styles(parts.legend, "left", "right", "top", "bottom"), styles(parts.strip, "left", "right", "bottom"), styles(bar, "left", "right", "top"), styles(parts.cards, "top", "maxHeight"), styles(parts.strip, "maxWidth"), styles(parts.stage, "--pill-center", "--pill-width")];
  const stage = ({ width, height }: typeof full) => { Object.assign(parts.stage, { offsetWidth: width, offsetHeight: height }); resized(); };
  room.give({ ...builder, size: () => docked });
  const before = places();
  const chrome = { fullScreen: () => ({ left: 438, top: 62 }), size: () => full };
  room.give({ ...builder, ...chrome });
  const after = places();
  expect(after).not.toEqual(before);
  // Said in pixels: a share of the stage would be one of the size it still has.
  expect(after.slice(4).flat()).toEqual(["562px", "719px", "562px"]);
  for (const width of [900, 1100, 1280]) { stage({ width, height: 720 }); expect(places(), `${width} wide`).toEqual(after); }
  // The same as in a stage that has been that large all along.
  room.give({ ...builder, fullScreen: chrome.fullScreen });
  expect(places()).toEqual(after);
  room.give({ ...builder, size: () => docked });
  expect(places()).toEqual(before);
  for (const width of [1100, 900, 828]) { stage({ width, height: 644 }); expect(places(), `${width} wide`).toEqual(before); }
});

it("says while the stage glides, and tells who waits once it has arrived", () => {
  const { stage, legend } = stand(), placed = vi.fn(), glides: object[] = [];
  expect(room.moving()).toBe(false);
  Object.assign(stage, { getAnimations: () => glides });
  room.give({ ...builder, size: () => ({ width: 828, height: 644 }) });
  nextFrame();
  room.onPlaced(placed);
  glides.push({});
  expect(room.moving()).toBe(true);
  // All have their last places; to measure them now would stop their glide.
  resized();
  expect(placed).not.toHaveBeenCalled();
  glides.pop();
  expect(room.moving()).toBe(false);
  // A glide within the stage is not the stage's own.
  legend.dispatchEvent(new HostEvent("transitionend", { bubbles: true }));
  nextFrame();
  expect(placed).not.toHaveBeenCalled();
  stage.dispatchEvent(new HostEvent("transitionend", { bubbles: true }));
  nextFrame();
  expect(placed).toHaveBeenCalledTimes(1);
});

it("lets the timeline's width glide with its place", () => {
  const dock = cssRules("src/components/builder/MapBuilder.module.css").find(({ selector }) => selector === ".timelineDock")!.body;
  for (const property of ["left", "right", "bottom", "max-width"]) expect(dock).toMatch(new RegExp(`transition:[^;]*${property} var\\(--dur-panel\\) var\\(--ease-panel\\)`));
});

it("keeps the bar for drawing off the widgets when its line gets longer", () => {
  const parts = stand(), bar = part(432, 74);
  Object.assign(parts.stage, { offsetWidth: 988, offsetHeight: 824 });
  hold("draw", bar);
  room.give(builder);
  const from = (side: "left" | "right") => parseFloat(String(bar.style[side])), right = () => 988 - from("right");
  const widgets = 988 - 16 - 248;
  expect(right()).toBeLessThanOrEqual(widgets - 8);
  for (const wide of [557, 594, 1400]) {
    Object.assign(bar, { getBoundingClientRect: () => ({ left: 0, top: 0, right: wide, bottom: 74, width: wide, height: 74 }) });
    watched.get(bar)!();
    nextFrame();
    expect(right(), `${wide} wide`).toBe(widgets - 8);
    expect(right() - from("left"), `${wide} wide`).toBeGreaterThanOrEqual(Math.min(wide, 654));
  }
});

it("moves a legend for what the builder says only where that stays", () => {
  const parts = stand();
  Object.assign(parts.stage, { offsetWidth: 608, offsetHeight: 692 });
  const line = part(90, 34, "data-save-status"), chip = part(90, 34, "data-save-status-chip", [line]);
  chip.setAttribute("data-on", ""); line.setAttribute("data-on", "");
  hold("states", part(600, 34, "", [chip]));
  const top = () => { room.give(null); room.give({ ...builder, corner: "top-left" }); return parts.legend.style.top; };
  expect(top()).toBe("16px");
  // What was not saved says so until it is.
  line.setAttribute("data-tone", "warn");
  expect(top()).toBe("58px");
  line.removeAttribute("data-tone"); chip.removeAttribute("data-on"); line.removeAttribute("data-on");
  hold("states", part(600, 34, "", [part(300, 34, "data-state-card")]));
  expect(top()).toBe("58px");
});

it("lets the cards scroll that have too little room over the legend, and measures the whole of them", () => {
  // A window 1024 × 768 with the bar for drawing open.
  const parts = stand();
  Object.assign(parts.stage, { offsetWidth: 608, offsetHeight: 692 });
  hold("draw", part(432, 118));
  const card = part(400, 420, "data-state-card"), stack = part(400, 428, "", [card]);
  const corner = part(400, 428, "", [stack]);
  hold("states", corner);
  room.give(builder);
  const most = parseFloat(String(corner.style.maxHeight)), top = parseFloat(String(corner.style.top));
  // What scrolls is seen a little under its corner, in the room for a shadow.
  const under = -parseFloat(/margin: -8px -16px (-\d+)px/.exec(cssRules("src/components/builder/MapBuilder.module.css").find(({ selector }) => selector === ".stateCards:has([data-state-card])")!.body)![1]);
  expect(top).toBe(142);
  const from = (el: HostElement, name: string, none = 0) => parseFloat(String(el.style[name] || none));
  expect(top + most + under).toBe(692 - from(parts.legend, "bottom") - from(parts.panel, "maxHeight", 223) - 8);
  // It is that high now, and its reader has scrolled a little.
  const high = (el: HostElement, height: number, from = 0) => Object.assign(el, { getBoundingClientRect: () => ({ left: 0, top: from, right: 400, bottom: from + height, width: 400, height }) });
  Object.assign(high(stack, most), { scrollTop: 40, scrollHeight: 446, clientHeight: most + 18 });
  high(corner, most);
  high(card, 420, -40);
  watched.get(stack)!();
  nextFrame();
  expect(corner.style.maxHeight).toBe(`${most}px`);
  // With the bar closed there is room for the whole card.
  room.give(null);
  expect(corner.style.maxHeight).toBe("");
});

it("lets what a reader's page says scroll in a low window, and measures the whole of it", () => {
  // A window 700 × 560: what the page says would push the legend onto the timeline.
  const parts = stand();
  Object.assign(parts.stage, { offsetWidth: 604, offsetHeight: 484 });
  parts.letGo.cards();
  const said = part(312, 320, "data-reader-states"), corner = part(312, 320, "", [said]);
  const letGo = hold("states", corner);
  const reader: StageGiven = { page: "reader", corner: "top-left", pill: false };
  room.give(reader);
  const most = parseFloat(String(corner.style.maxHeight));
  const under = -parseFloat(/margin: -8px -16px (-\d+)px/.exec(cssRules("src/components/reader/MapReader.module.css").find(({ selector }) => selector === ":global([data-scrolls]) > .states")!.body)![1]);
  expect(corner.hasAttribute("data-scrolls")).toBe(true);
  // Under it the legend, as low as it can still be read, and under that the timeline.
  expect(16 + most + under + 10).toBe(parseFloat(String(parts.legend.style.top)));
  expect(parseFloat(String(parts.legend.style.top)) + parseFloat(String(parts.panel.style.maxHeight))).toBe(484 - 16 - 112 - 10);
  // It is that high now, and stays so when it is measured again.
  Object.assign(corner, { getBoundingClientRect: () => ({ left: 0, top: 0, right: 312, bottom: most, width: 312, height: most }) });
  Object.assign(said, { scrollHeight: 338, clientHeight: most + 18 });
  watched.get(said)!();
  nextFrame();
  expect(corner.style.maxHeight).toBe(`${most}px`);
  // Without a timeline there is room for all of it.
  parts.letGo.strip();
  nextFrame();
  expect([corner.style.maxHeight, corner.hasAttribute("data-scrolls")]).toEqual(["", false]);
  letGo();
});

it("gives a card more width than a line of words", () => {
  const parts = stand();
  Object.assign(parts.stage, { offsetWidth: 474, offsetHeight: 644 });
  const line = part(132, 34, "data-save-status-chip"), end = () => 474 - parseFloat(String(corner.style.right));
  line.setAttribute("data-on", "");
  let corner = part(132, 34, "", [line]);
  const letGo = hold("states", corner);
  room.give(builder);
  expect(end()).toBeLessThanOrEqual(474 - 16 - 248);
  letGo();
  corner = part(132, 327, "", [part(132, 327, "data-state-card")]);
  hold("states", corner);
  room.give({ ...builder });
  expect(end()).toBe(474 - 16);
});

it("hears when a line that passes turns into one that stays, though the corner is as large as before", () => {
  const parts = stand();
  Object.assign(parts.stage, { offsetWidth: 608, offsetHeight: 692 });
  const line = part(90, 34, "data-save-status"), chip = part(90, 34, "data-save-status-chip", [line]);
  chip.setAttribute("data-on", ""); line.setAttribute("data-on", "");
  hold("states", part(600, 34, "", [part(0, 0), chip]));
  room.give({ ...builder, corner: "top-left" });
  expect(parts.legend.style.top).toBe("16px");
  line.setAttribute("data-tone", "warn");
  watched.get(chip)!();
  nextFrame();
  expect(parts.legend.style.top).toBe("58px");
});

it("leaves the credit of a published page where it is when the pointer's place joins it", () => {
  // The timeline of a window 1440 wide ends 55 px before the credit.
  const stage = part(1440, 900), coordinates = part(124, 14, "data-cursor-room");
  hold("stage", stage);
  hold("strip", part(680, 112));
  const credit = part(305, 22);
  hold("credit", credit);
  const page: StageGiven = { page: "published", corner: "bottom-left", pill: false };
  room.give(page);
  expect(credit.style.bottom).toBe("10px");
  credit.appendChild(coordinates);
  room.give(null);
  room.give(page);
  expect(credit.style.bottom).toBe("138px");
  const pointed = part(305 + 96, 22, "", [part(90, 14, "data-cursor-readout"), part(124, 14, "data-cursor-room")]);
  hold("credit", pointed);
  room.give({ ...page });
  expect(pointed.style.bottom).toBe("138px");
});
