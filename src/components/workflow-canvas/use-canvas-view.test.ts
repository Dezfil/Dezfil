import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { HookHarness } from "./hook-harness";
import type { View } from "./node-in-view";
import type { FlowNode } from "./to-flow";
import { useCanvasView } from "./use-canvas-view";

/**
 * The canvas moving by itself, over a made-up page: the flow area fills a
 * 1440 px screen, the pane and the buttons end at 484, the node's panel takes
 * the right edge from 1086 and the assistant's pane from 1000 with the panel
 * left of it.
 */

const page = vi.hoisted(() => ({
  view: { x: 0, y: 0, zoom: 1 } as { x: number; y: number; zoom: number },
  sent: [] as { to: { x: number; y: number; zoom: number }; duration?: number }[],
  size: { width: 1440, height: 800 },
  area: { left: 0, top: 0, clientLeft: 0, clientTop: 0 },
  free: { left: 484, top: 62, right: 1440, bottom: 700 },
  words: 0,
}));

vi.mock("react", async (original) => ({ ...(await original<object>()), ...(await import("./hook-harness")).hookReact }));
const flow = vi.hoisted(() => ({
  getViewport: () => ({ ...page.view }),
  getZoom: () => page.view.zoom,
  setViewport: (to: { x: number; y: number; zoom: number }, options?: { duration?: number }) => {
    page.sent.push({ to, duration: options?.duration });
    return Promise.resolve(true);
  },
}));
vi.mock("@xyflow/react", async (original) => ({
  ...(await original<object>()),
  useReactFlow: () => flow,
  useStore: (read: (s: typeof page.size) => unknown) => read(page.size),
}));
vi.mock("./CanvasFurniture", () => ({ clearRectOf: () => page.free }));

/** Three tiles in a row; their words are as wide as the tile unless a test says more. */
const NODES = [
  { id: "near", position: { x: 600, y: 200 } },
  { id: "far", position: { x: 1000, y: 200 } },
  { id: "further", position: { x: 1200, y: 200 } },
] as unknown as FlowNode[];
const TILE = 144;
const PANEL = 1072;
const BOTH = 700;

const frames = new Map<number, () => void>();
let asked = 0;
const paint = () => {
  const due = [...frames.values()];
  frames.clear();
  for (const run of due) run();
};

function target() {
  const heard = new Map<string, Set<(e: object) => void>>();
  return {
    addEventListener: (type: string, fn: (e: object) => void) => heard.set(type, (heard.get(type) ?? new Set()).add(fn)),
    removeEventListener: (type: string, fn: (e: object) => void) => heard.get(type)?.delete(fn),
    /** On the canvas, or on something that lies over it. */
    fire: (type: string, on: "canvas" | "panel" = "canvas") => heard.get(type)?.forEach((fn) => fn({ target: { closest: () => (on === "canvas" ? {} : null) } })),
    listeners: () => [...heard.values()].reduce((n, s) => n + s.size, 0),
  };
}

function open({ still = false } = {}) {
  const win = target();
  vi.stubGlobal("window", { ...win, matchMedia: () => ({ matches: still }) });
  const host = {
    ...target(),
    querySelector: () => ({ ...page.area, getBoundingClientRect: () => page.area }),
    querySelectorAll: () => [{ getBoundingClientRect: () => ({ width: page.words }) }],
  };
  const props = { selected: null as string | null, assistantOpen: false };
  const setView = vi.fn();
  const hostRef = { current: host as unknown as HTMLDivElement };
  const nodesRef = { current: NODES };
  const hook = new HookHarness(() => useCanvasView({ hostRef, nodesRef, setView, ...props }));
  return {
    hook,
    win,
    host,
    setView,
    /** The page draws again with this, and the frame after it comes. */
    show(next: Partial<typeof props>, free?: number) {
      Object.assign(props, next);
      if (free !== undefined) page.free = { ...page.free, right: free };
      hook.render();
      paint();
    },
    /** The canvas arrives where it was last sent. */
    arrive() {
      const last = page.sent.at(-1);
      if (last) page.view = last.to;
    },
  };
}
const sentTo = (): View[] => page.sent.map((s) => s.to);

beforeEach(() => {
  frames.clear();
  page.view = { x: 0, y: 0, zoom: 1 };
  page.sent = [];
  page.size = { width: 1440, height: 800 };
  page.area = { left: 0, top: 0, clientLeft: 0, clientTop: 0 };
  page.free = { left: 484, top: 62, right: 1440, bottom: 700 };
  page.words = 0;
  vi.stubGlobal("requestAnimationFrame", (fn: () => void) => {
    frames.set(++asked, fn);
    return asked;
  });
  vi.stubGlobal("cancelAnimationFrame", (n: number) => frames.delete(n));
  vi.stubGlobal("CSS", { escape: (s: string) => s });
});
afterEach(() => vi.unstubAllGlobals());

describe("a chosen node beside its panel", () => {
  it("asks for no frame and sends the canvas nowhere on a page with nothing chosen", () => {
    open();
    expect(frames.size).toBe(0);
    expect(sentTo()).toEqual([]);
  });

  it("leaves the canvas where the node already stands beside the panel", () => {
    const c = open();
    c.show({ selected: "near" }, PANEL);
    expect(sentTo()).toEqual([]);
  });

  it("goes sideways until the node stands beside the panel, and back when it closes", () => {
    const c = open();
    c.show({ selected: "far" }, PANEL);
    expect(sentTo()).toEqual([{ x: PANEL - (1000 + TILE), y: 0, zoom: 1 }]);
    c.arrive();
    c.show({ selected: null }, 1440);
    expect(sentTo().at(-1)).toEqual({ x: 0, y: 0, zoom: 1 });
  });

  it("counts a name wider than the tile", () => {
    page.words = TILE + 60;
    const c = open();
    c.show({ selected: "far" }, PANEL);
    expect(sentTo()).toEqual([{ x: PANEL - (1000 + TILE) - 30, y: 0, zoom: 1 }]);
  });

  it("goes back to before the first of several nodes chosen", () => {
    const c = open();
    c.show({ selected: "far" }, PANEL);
    c.arrive();
    c.show({ selected: "further" });
    expect(sentTo().at(-1)).toEqual({ x: PANEL - (1200 + TILE), y: 0, zoom: 1 });
    c.arrive();
    c.show({ selected: null }, 1440);
    expect(sentTo().at(-1)).toEqual({ x: 0, y: 0, zoom: 1 });
  });

  it("does not go back where the person moved the canvas meanwhile", () => {
    const c = open();
    c.show({ selected: "far" }, PANEL);
    c.arrive();
    page.view = { ...page.view, x: page.view.x - 80 };
    c.show({ selected: null }, 1440);
    expect(sentTo()).toHaveLength(1);
  });

  it("waits for the release of a press that may become a drag", () => {
    const c = open();
    c.host.fire("pointerdown");
    c.show({ selected: "far" }, PANEL);
    expect(sentTo()).toEqual([]);
    c.win.fire("pointerup");
    paint();
    expect(sentTo()).toEqual([{ x: PANEL - (1000 + TILE), y: 0, zoom: 1 }]);
  });

  describe("taken hold of on its way", () => {
    const END = PANEL - (1000 + TILE);
    /** The canvas on its way to the chosen node, not quite half there. */
    const onItsWay = () => {
      const c = open();
      c.show({ selected: "far" }, PANEL);
      expect(sentTo()).toEqual([{ x: END, y: 0, zoom: 1 }]);
      page.view = { x: -30, y: 0, zoom: 1 };
      page.sent = [];
      return c;
    };
    const letGo = (c: ReturnType<typeof open>) => { c.win.fire("pointerup"); paint(); };

    it("stands still under the pointer, and stays where the person drags it", () => {
      const c = onItsWay();
      c.host.fire("pointerdown");
      expect(page.sent).toEqual([{ to: { x: -30, y: 0, zoom: 1 }, duration: undefined }]);
      page.view = { x: -60, y: 20, zoom: 1 };
      letGo(c);
      c.show({ selected: null }, 1440);
      expect(page.sent).toHaveLength(1);
    });

    it("goes on after a press that moved nothing, and still finds its way back", () => {
      const c = onItsWay();
      c.host.fire("pointerdown");
      letGo(c);
      expect(sentTo().at(-1)).toEqual({ x: END, y: 0, zoom: 1 });
      c.arrive();
      c.show({ selected: null }, 1440);
      expect(sentTo().at(-1)).toEqual({ x: 0, y: 0, zoom: 1 });
    });

    it("goes to the next node from where it was stopped, and back to where it began", () => {
      const c = onItsWay();
      c.host.fire("pointerdown");
      c.show({ selected: "further" }, PANEL);
      letGo(c);
      expect(sentTo().at(-1)).toEqual({ x: PANEL - (1200 + TILE), y: 0, zoom: 1 });
      c.arrive();
      c.show({ selected: null }, 1440);
      expect(sentTo().at(-1)).toEqual({ x: 0, y: 0, zoom: 1 });
    });

    it("is the person's after a scroll, though they stop between here and there", () => {
      const c = onItsWay();
      c.host.fire("wheel");
      page.view = { x: -50, y: 0, zoom: 1 };
      c.show({ selected: null }, 1440);
      expect(page.sent).toEqual([]);
    });

    it("goes on while something over the canvas is pressed or scrolled", () => {
      const c = onItsWay();
      c.host.fire("wheel", "panel");
      c.host.fire("pointerdown", "panel");
      letGo(c);
      expect(page.sent).toEqual([]);
      c.show({ selected: null }, 1440);
      expect(sentTo()).toEqual([{ x: 0, y: 0, zoom: 1 }]);
    });
  });

  it("moves without an animation where the person asked for less motion", () => {
    const still = open({ still: true });
    still.show({ selected: "far" }, PANEL);
    expect(page.sent.at(-1)?.duration).toBe(0);
    page.sent = [];
    const moving = open();
    moving.show({ selected: "far" }, PANEL);
    expect(page.sent.at(-1)?.duration).toBeGreaterThan(0);
  });

  it("makes room for the assistant's pane, and takes that back when it closes", () => {
    const c = open();
    c.show({ selected: "far" }, PANEL);
    c.arrive();
    c.show({ assistantOpen: true }, BOTH);
    expect(sentTo().at(-1)).toEqual({ x: BOTH - (1000 + TILE), y: 0, zoom: 1 });
    c.arrive();
    c.show({ assistantOpen: false }, PANEL);
    expect(sentTo().at(-1)).toEqual({ x: PANEL - (1000 + TILE), y: 0, zoom: 1 });
  });

  it("centres a node chosen in the results and brings it beside the panel in one move", () => {
    const c = open();
    c.hook.value.centreOn(1200 + TILE / 2, 272);
    expect(sentTo()).toEqual([{ x: 720 - 1272, y: 400 - 272, zoom: 1 }]);
    c.show({ selected: "further" }, 780);
    // From where the canvas was going, not from where it had got to.
    expect(sentTo().at(-1)).toEqual({ x: 780 - (1200 + TILE), y: 128, zoom: 1 });
  });

  it("listens to nothing after the page is left", () => {
    const c = open();
    expect(c.host.listeners() + c.win.listeners()).toBeGreaterThan(0);
    c.hook.unmount();
    expect(c.host.listeners() + c.win.listeners()).toBe(0);
  });
});

describe("the change between the full view and the framed one", () => {
  const frame = (c: ReturnType<typeof open>) => {
    c.hook.value.onView("framed");
    page.area = { left: 438, top: 14, clientLeft: 1, clientTop: 1 };
    page.size = { width: 980, height: 600 };
    c.hook.render();
  };

  it("keeps every tile under the same pixels", () => {
    const c = open();
    page.view = { x: 30, y: 40, zoom: 0.8 };
    frame(c);
    expect(c.setView).toHaveBeenCalledWith("framed");
    expect(page.sent).toEqual([{ to: { x: 30 - 439, y: 40 - 15, zoom: 0.8 }, duration: undefined }]);
  });

  it("is no move of the person's: closing the panel still goes back", () => {
    const c = open();
    c.show({ selected: "far" }, PANEL);
    c.arrive();
    frame(c);
    c.arrive();
    c.show({ selected: null }, 1440);
    expect(sentTo().at(-1)).toEqual({ x: -439, y: -15, zoom: 1 });
  });
});
