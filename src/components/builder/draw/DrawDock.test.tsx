import { act, useEffect, useRef } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CameraHandle } from "../../map/camera-handle";
import { HostElement, HostEvent, installDomHost } from "../../testing/dom-host";
import { DrawDock } from "./DrawDock";
import { DrawOverlay } from "./DrawOverlay";
import { DrawPill } from "./DrawPill";
import { theDraft } from "./draft";
import { drawState, finishDraw, openDraw, resetDraw, setDrawSelection } from "./draw-mode";
import { ShapeLane } from "./shape-lane";
import { useDrawSession } from "./use-draw-session";

/**
 * The bar over the map while drawing: its tools, its words and Done, over
 * the real draft and the real session. The camera is a stand-in that takes
 * a pixel for a degree, and the server answers when the test lets it.
 */

const camera = {
  project: ([x, y]: [number, number]) => ({ x, y }),
  unproject: ({ x, y }: { x: number; y: number }) => [x, y],
  onCameraMove: () => () => {},
} as unknown as CameraHandle;
const SHAPE = { layerId: "l", table: "sketch", tableId: "t", featureId: "f9", kind: "polygon" };

interface Sent {
  path: string;
  geometry: { type: string; coordinates: unknown };
  answer: (response: Response) => void;
}

let host: ReturnType<typeof installDomHost>;
let root: ReturnType<typeof createRoot>;
let page: HostElement;
let sent: Sent[];
let observed: (() => void)[];
const announce = vi.fn(), deleted = vi.fn(), heights = vi.fn();
const quiet = async () => {};

const ask = vi.fn((input: RequestInfo | URL, init?: RequestInit) => new Promise<Response>((answer) => {
  sent.push({ path: String(input), geometry: JSON.parse(String(init?.body)).feature.geometry, answer });
}));

let shapes: ShapeLane;
function Stage() {
  const drawing = useDrawSession({
    shapes, mapId: "m", announce, onLayerMinted: quiet, refreshTable: quiet, reload: quiet, reloadSketches: quiet, onSelectionGone: quiet,
  });
  const pencil = useRef<HTMLButtonElement>(null);
  useEffect(() => { openDraw(); }, []);
  return (
    <>
      <button ref={pencil} aria-label="Draw" />
      <DrawOverlay camera={camera} commit={drawing.commit} waiting={drawing.waiting} selectedGeometry={null} onMoveVertex={quiet} />
      <DrawDock committedCount={drawing.session?.committed.length ?? 0} layerName={drawing.session?.layerName ?? null}
        onDeleteSelected={deleted} onHeight={heights} pencilRef={pencil} />
      <DrawPill onDeleteSelected={deleted} />
    </>
  );
}

const bar = () => page.querySelector("[data-draw-bar]");
const tools = () => page.querySelector('[role="toolbar"]')!;
const words = () => page.querySelectorAll('[role="status"]').map((el) => el.textContent);
const button = (name: string) =>
  page.querySelectorAll("button").find((b) => b.getAttribute("aria-label") === name || b.textContent === name)!;
const press = (el: HostElement, detail = 1) => act(async () => {
  el.dispatchEvent(Object.assign(new HostEvent("click", { bubbles: true, cancelable: true }), { detail }));
});
/** A key as a browser sends it: on to the window, and a button's Enter is a
 * click unless somebody took the press. */
const key = (name: string, el: HostElement = page) => act(async () => {
  const event = Object.assign(new HostEvent("keydown", { bubbles: true, cancelable: true }), { key: name });
  if (el.dispatchEvent(event) && name === "Enter" && el.tagName === "BUTTON")
    el.dispatchEvent(Object.assign(new HostEvent("click", { bubbles: true, cancelable: true }), { detail: 0 }));
});
const place = async (...at: [number, number][]) => {
  for (const [clientX, clientY] of at)
    await act(async () => {
      page.querySelector("svg[data-armed]")!.dispatchEvent(Object.assign(new HostEvent("click", { bubbles: true }), { clientX, clientY }));
    });
};
const stored = (n: number) => act(async () => {
  sent[n].answer(Response.json({ featureId: `f${n}`, table: "sketch", tableId: "t", layerId: "l", layerName: "Sketch" }));
});

beforeEach(async () => {
  sent = []; observed = []; shapes = new ShapeLane();
  [announce, deleted, heights, ask].forEach((mock) => mock.mockClear());
  host = installDomHost();
  host.document.addEventListener("keydown", (e) => { host.window.dispatchEvent(e); });
  vi.stubGlobal("fetch", ask);
  vi.stubGlobal("HTMLElement", HostElement);
  vi.stubGlobal("ResizeObserver", class {
    constructor(private readonly tell: () => void) {}
    observe(el: HostElement) { if (el.hasAttribute("data-draw-bar")) observed.push(this.tell); }
    disconnect() { observed = observed.filter((tell) => tell !== this.tell); }
  });
  Object.defineProperty(HostElement.prototype, "getBoundingClientRect", { configurable: true, value: () => ({ left: 0, top: 0 }) });
  page = host.document.createElement("div");
  host.document.body.appendChild(page);
  root = createRoot(page as unknown as Element);
  await act(async () => root.render(<Stage />));
});
afterEach(() => {
  act(() => { resetDraw(); root.unmount(); });
  delete (HostElement.prototype as unknown as Record<string, unknown>).getBoundingClientRect;
  host.uninstall();
  vi.unstubAllGlobals();
});

describe("the bar", () => {
  it("holds the tools, Done after them, and one line of words", async () => {
    const buttons = tools().querySelectorAll("button");
    expect(buttons.map((b) => b.getAttribute("aria-label") ?? b.textContent)).toEqual([
      "Move the map", "Select a drawn shape", "Draw points", "Draw a line", "Draw a polygon", "Draw a rectangle", "Draw a circle", "Draw freehand", "Done",
    ]);
    expect(tools().getAttribute("aria-label")).toBe("Draw tools");
    // Done is no tool that could be picked.
    expect(buttons.filter((b) => b.hasAttribute("aria-pressed"))).toHaveLength(8);
    expect(words()).toEqual(["Draw Pick a tool. This session’s shapes become one layer"]);
    expect(bar()!.contains(page.querySelector('[role="status"]'))).toBe(true);
    expect(page.textContent).not.toContain("Esc closes");
    await press(button("Draw a line"));
    expect(button("Draw a line").getAttribute("aria-pressed")).toBe("true");
    expect(words()).toEqual(["Line Click to place vertices · double-click or Enter finishes ⌫ removes the last"]);
  });

  it("says what the drawing holds once something is stored", async () => {
    await press(button("Draw points"));
    await place([10, 10]);
    await stored(0);
    await press(button("Draw points"));
    expect(words()).toEqual(["Draw Sketch · 1 shape · pick a tool to keep drawing"]);
  });

  it("tells how high it stands, for what keeps clear of it", async () => {
    Object.assign(bar()!, { offsetHeight: 93 });
    observed.forEach((tell) => tell());
    expect(heights).toHaveBeenLastCalledWith(93);
    await press(button("Done"));
    expect(observed).toEqual([]);
  });

  it("names a selected shape under the tools, with Delete and no second Done", async () => {
    await act(async () => setDrawSelection(SHAPE));
    expect(words()).toEqual(["Polygon drag a handle to move a vertex Delete or press ⌫"]);
    expect(page.querySelectorAll("button").filter((b) => b.textContent === "Done")).toHaveLength(1);
    await press(button("Delete"));
    expect(deleted).toHaveBeenCalledExactlyOnceWith(SHAPE);
    await press(button("Draw a line"));
    expect(drawState().selected).toBeNull();
    await act(async () => setDrawSelection(SHAPE));
    await press(button("Done"));
    expect(drawState()).toEqual({ open: false, tool: null, selected: null });
    expect(words()).toEqual([]);
  });

  it("leaves a shape selected without drawing its pill, whose Done lets go of it", async () => {
    await press(button("Done"));
    await act(async () => setDrawSelection(SHAPE));
    expect(bar()).toBeNull();
    expect(words()).toEqual(["Polygon drag a handle to move a vertex Delete or press ⌫Done"]);
    await press(button("Done"));
    expect(drawState().selected).toBeNull();
  });
});

describe("Done", () => {
  const LINE = { type: "LineString", coordinates: [[1, 1], [9, 9]] };

  it.each([
    ["a line of two points", "Draw a line", [[1, 1], [9, 9]], LINE],
    ["a polygon of three", "Draw a polygon", [[1, 1], [99, 1], [99, 99]], { type: "Polygon", coordinates: [[[1, 1], [99, 1], [99, 99], [1, 1]]] }],
    ["one point of a line", "Draw a line", [[1, 1]], null],
    ["two points of a polygon", "Draw a polygon", [[1, 1], [99, 1]], null],
    ["nothing", "Draw a line", [], null],
  ] as [string, string, [number, number][], Sent["geometry"] | null][])("ends drawing with what stands: %s", async (_what, tool, points, kept) => {
    await press(button(tool));
    await place(...points);
    await press(button("Done"));
    expect(bar()).toBeNull();
    expect(sent.map(({ geometry }) => geometry)).toEqual(kept ? [kept] : []);
    if (kept) await stored(0);
    expect(announce.mock.calls).toEqual(kept ? [["Sketch saved · 1 shape · sketch"]] : []);
    expect(page.querySelectorAll("[data-waiting]")).toEqual([]);
  });

  it("leaves the draft behind when Escape or the pencil end drawing, as they always did", async () => {
    await press(button("Draw a line"));
    await place([1, 1], [9, 9]);
    for (let i = 0; i < 3; i++) await key("Escape");
    expect(drawState().open).toBe(false);
    expect(sent).toEqual([]);
  });

  it("leaves Escape to a menu that is open", async () => {
    await press(button("Draw a line"));
    await place([1, 1], [9, 9]);
    const menu = host.document.createElement("div");
    menu.setAttribute("role", "menu");
    host.document.body.appendChild(menu);
    await key("Escape");
    expect([drawState().tool, theDraft()]).toMatchObject(["line", { positions: [[1, 1], [9, 9]] }]);
    menu.remove();
    await key("Escape");
    expect([drawState().tool, theDraft()]).toEqual(["line", null]);
  });

  it("works by keyboard: one Enter keeps the draft, ends drawing and hands the focus to the pencil", async () => {
    await press(button("Draw a line"));
    await place([1, 1], [9, 9]);
    button("Done").focus();
    await key("Enter", button("Done"));
    expect(drawState().open).toBe(false);
    expect(sent.map(({ geometry }) => geometry)).toEqual([LINE]);
    expect(host.document.activeElement).toBe(button("Draw"));
    // Anywhere else Enter finishes the draft, and drawing goes on.
    await act(async () => openDraw());
    await press(button("Draw a line"));
    await place([1, 1], [9, 9]);
    await key("Enter");
    expect(drawState().tool).toBe("line");
    await stored(0);
    expect(sent).toHaveLength(2);
  });

  it("leaves the focus alone when it is clicked", async () => {
    await press(button("Done"));
    expect(host.document.activeElement).not.toBe(button("Draw"));
  });

  it("asked for twice before the page is drawn again, over a shape that is stored slowly, keeps each shape once and in one dataset", async () => {
    await press(button("Draw points"));
    await place([5, 5]);
    await press(button("Draw a line"));
    await place([1, 1], [9, 9]);
    // The draft is still the overlay's when the second one comes.
    await act(async () => { finishDraw(); finishDraw(); });
    expect(sent).toHaveLength(1);
    expect(announce).not.toHaveBeenCalled();
    await stored(0);
    await stored(1);
    expect(sent.map(({ path, geometry }) => [path, geometry.type])).toEqual([
      ["/api/maps/m/sketches", "Point"],
      ["/api/sketches/t/features", "LineString"],
    ]);
    expect(announce.mock.calls).toEqual([["Sketch saved · 2 shapes · sketch"]]);
  });

  it("keeps the last shape on the map when the server refuses it, and does not call the drawing saved", async () => {
    await press(button("Draw points"));
    await place([5, 5]);
    await stored(0);
    await press(button("Draw a line"));
    await place([1, 1], [9, 9]);
    await press(button("Done"));
    await act(async () => { sent[1].answer(Response.json({ error: { code: "invalid", message: "This sketch is full." } }, { status: 422 })); });
    expect(announce).not.toHaveBeenCalled();
    expect(page.querySelectorAll('[data-waiting="refused"]')).toHaveLength(1);
    expect(sent).toHaveLength(2);
  });
});
