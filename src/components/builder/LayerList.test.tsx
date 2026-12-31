import { act, useState } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Layer } from "@/lib/metadata/maps";
import { aLayer } from "../testing/a-map";
import { HostElement, HostEvent } from "../testing/dom-host";
import { mountForm } from "../testing/field-host";
import { LayerList } from "./LayerList";
import { measureFromRow } from "./layer-row/row-at-top";
import type { LayerRenderData } from "./render-data";

/**
 * The layer list: what a row says of its layer, and an open layer's row, which
 * stays at the top of the panel while its settings are scrolled.
 */
const nothing = () => {};
const list = (layers: Layer[], renders: Record<string, LayerRenderData>, selectedId: string | null, onSelect: (id: string | null) => void = nothing) => (
  <LayerList layers={layers} renders={renders} selectedId={selectedId} onSelect={onSelect} onToggle={nothing} onDelete={nothing} onDuplicate={nothing}
    onRename={nothing} onFit={nothing} onEditSource={nothing} onReorder={nothing} stylePanel={() => <p>settings</p>}
    layerDataDownloads={{ start: () => true, active: () => false }} />
);
const ready = (over: object = {}) => ({ layerId: "roads", ok: true, mode: "inline", featureCount: 1234, ...over }) as unknown as LayerRenderData;

describe("what a row says of its layer", () => {
  const row = (render: LayerRenderData | undefined, over: Partial<Layer> = {}) => {
    const html = renderToStaticMarkup(list([aLayer({ id: "roads", name: "Roads", ...over })], render ? { roads: render } : {}, null));
    return /<span class="[^"]*meta[^"]*"[^>]*>(.*?)<\/span><\/button>/.exec(html)![1];
  };
  const words = (html: string) => html.replace(/<[^>]*>/g, "").trim();
  it.each<[string, LayerRenderData | undefined, string]>([
    ["no answer yet", undefined, "Loading…"],
    ["its count", ready(), "1,234 features"],
    ["its count, however it is sent", ready({ mode: "tiled" }), "1,234 features"],
    ["a large layer being prepared", ready({ mode: "tiled", tiles: { state: "building" } }), "Preparing the layer…"],
    ["a failure", ready({ ok: false, error: { code: "query_failed", message: "No such column." } }), "error"],
    ["a table that is gone", ready({ ok: false, error: { code: "table_missing", message: 'The table "trips" does not exist.' } }), "Table trips is gone"],
  ])("is right with %s", (_what, render, wanted) => {
    expect(words(row(render))).toBe(wanted);
  });

  it("turns the app's sign beside Loading, and beside nothing else", () => {
    expect(row(undefined)).toContain('aria-hidden="true"');
    expect(row(undefined)).toMatch(/<span class="[^"]*spin/);
    for (const render of [ready(), ready({ mode: "tiled", tiles: { state: "building" } }), ready({ ok: false })]) expect(row(render)).not.toMatch(/spin/);
  });
});

/** Rows 50 high in a panel that starts at 100, 14 of air over them and 6
 * between; an open layer's settings are 900 high. */
describe("an open layer's row", () => {
  const TOP = 100, ROW = 50, SETTINGS = 900;
  let page: ReturnType<typeof mountForm>;
  let scrolled: number;
  /** What watches a row: told by the test when it comes to the top. */
  let watching: Map<HostElement, (entries: object[]) => void>;
  const proto = HostElement.prototype as unknown as Record<string, unknown>;
  const cards = () => page.all("li");
  const isOpen = (card: HostElement) => card.children.length > 1;
  const cardTop = (card: HostElement) => {
    const over = cards().slice(0, cards().indexOf(card));
    return TOP + 14 + over.reduce((sum, each) => sum + ROW + (isOpen(each) ? SETTINGS : 0) + 6, 0) - scrolled;
  };
  const rowTop = (card: HostElement) => {
    const place = cardTop(card);
    return isOpen(card) ? Math.min(Math.max(place, TOP), place + SETTINGS) : place;
  };
  beforeEach(() => {
    page = mountForm();
    scrolled = 0;
    watching = new Map();
    // What the drag library asks a window for; nothing is dragged here.
    Object.assign(page.document.defaultView!, { getComputedStyle: () => ({ transform: "", transformOrigin: "" }),
      Document: class {}, HTMLElement: class {}, SVGElement: class {} });
    Object.defineProperties(proto, {
      clientTop: { configurable: true, get: () => 0 },
      firstElementChild: { configurable: true, get(this: HostElement) { return this.children[0] ?? null; } },
      scrollTop: { configurable: true, get: () => scrolled, set: (to: number) => { scrolled = to; } },
      getBoundingClientRect: { configurable: true, value(this: HostElement) {
        const card = this.closest("li")!;
        return { top: this === card ? cardTop(card) : rowTop(card), left: 0, width: 300, height: ROW, bottom: 0, right: 300 };
      } },
      toggleAttribute: { configurable: true, value(this: HostElement, name: string, on: boolean) { if (on) this.setAttribute(name, ""); else this.removeAttribute(name); } },
    });
    vi.stubGlobal("IntersectionObserver", class {
      constructor(private readonly told: (entries: object[]) => void) {}
      observe(row: HostElement) { watching.set(row, this.told); }
      disconnect() { for (const [row, told] of watching) if (told === this.told) watching.delete(row); }
    });
  });
  afterEach(() => {
    page.unmount();
    vi.unstubAllGlobals();
    for (const name of ["clientTop", "firstElementChild", "scrollTop", "getBoundingClientRect", "toggleAttribute"]) delete proto[name];
  });

  const layers = ["Stops", "Roads", "Parks"].map((name) => aLayer({ id: name.toLowerCase(), name }));
  function Panel({ first }: { first: string | null }) {
    const [selected, setSelected] = useState(first);
    return <div role="tabpanel">{list(layers, {}, selected, setSelected)}</div>;
  }
  const card = (name: string) => cards().find((each) => each.textContent.includes(name))!;
  const press = (name: string) => page.press(card(name).querySelector("[data-layer-select]")!);

  it("stands where it was pressed when its layer closes, from the top of the panel too", async () => {
    await page.render(<Panel first="parks" />);
    // The top card is Parks; its settings are scrolled a long way.
    scrolled = 600;
    expect(rowTop(card("Parks"))).toBe(TOP);
    await press("Parks");
    expect(isOpen(card("Parks"))).toBe(false);
    expect(rowTop(card("Parks"))).toBe(TOP);
  });

  it("does so for the last layer, and for a row pressed under the one that closes", async () => {
    await page.render(<Panel first="stops" />);
    scrolled = 700;
    await press("Stops");
    expect(rowTop(card("Stops"))).toBe(TOP);
    await page.render(<Panel key="again" first="parks" />);
    scrolled = 800;
    const at = rowTop(card("Roads"));
    await press("Roads");
    expect([isOpen(card("Parks")), isOpen(card("Roads")), rowTop(card("Roads"))]).toEqual([false, true, at]);
  });

  describe("pressed with a mouse", () => {
    /** One click of a mouse; `nth` counts the ones that follow each other quickly. */
    const click = (name: string, nth: number) => act(async () => {
      card(name).querySelector("[data-layer-select]")!.dispatchEvent(Object.assign(new HostEvent("click", { bubbles: true, cancelable: true }), { detail: nth }));
    });
    const wait = (ms: number) => act(async () => { vi.advanceTimersByTime(ms); });
    const standsAtTop = () => act(() => { const [[row, told]] = watching; told([{ rootBounds: { top: TOP + 1 }, boundingClientRect: { top: TOP }, intersectionRatio: 0.9, target: row }]); });
    beforeEach(() => { vi.useFakeTimers(); });
    afterEach(() => { vi.useRealTimers(); });

    it("closes from the top a moment later, so a double click names this layer and no other", async () => {
      await page.render(<Panel first="roads" />);
      scrolled = 500;
      standsAtTop();
      await click("Roads", 1);
      expect(isOpen(card("Roads"))).toBe(true);
      await click("Roads", 2);
      await wait(2000);
      expect(isOpen(card("Roads"))).toBe(true);
      await click("Roads", 1);
      await wait(2000);
      expect(isOpen(card("Roads"))).toBe(false);
    });

    it("waits nowhere else, and another row pressed meanwhile is the one that counts", async () => {
      await page.render(<Panel first="roads" />);
      await click("Roads", 1);
      expect(isOpen(card("Roads"))).toBe(false);
      await click("Roads", 1);
      scrolled = 500;
      standsAtTop();
      await click("Roads", 1);
      await click("Stops", 1);
      await wait(2000);
      expect(cards().filter(isOpen)).toEqual([card("Stops")]);
    });
  });

  it("is told apart only while it stands at the top with settings under it", async () => {
    await page.render(<Panel first="roads" />);
    expect(watching.size).toBe(1);
    const [[row, told]] = watching;
    expect(row.parentElement).toBe(card("Roads"));
    const entry = (top: number, shown: number) => [{ rootBounds: { top: TOP + 1 }, boundingClientRect: { top }, intersectionRatio: shown }];
    const atTop = (entries: object[]) => { act(() => told(entries)); return row.hasAttribute("data-at-top"); };
    expect([atTop(entry(170, 1)), atTop(entry(TOP, 0.98)), atTop(entry(TOP - 30, 0.4)), atTop(entry(TOP + 1, 1))]).toEqual([false, true, true, false]);
    // Cut at the panel's foot, it is not at its top.
    expect(atTop(entry(700, 0.5))).toBe(false);
    atTop(entry(TOP, 0.98));
    await press("Roads");
    expect([watching.size, row.hasAttribute("data-at-top")]).toEqual([0, false]);
  });
});

it("is picked up from its row, not from where its card begins", () => {
  const card = (top: number, row: number) => ({
    nodeType: 1, clientTop: 1, ownerDocument: { defaultView: { getComputedStyle: () => ({ transform: "", transformOrigin: "" }) } },
    getBoundingClientRect: () => ({ top, left: 0, width: 300, height: 950, bottom: top + 950, right: 300 }),
    firstElementChild: { getBoundingClientRect: () => ({ top: row }) },
  }) as unknown as HTMLElement;
  // At rest the row begins one border under its card.
  expect(measureFromRow(card(200, 201))).toMatchObject({ top: 200, height: 950, bottom: 1150 });
  expect(measureFromRow(card(-499, 100))).toMatchObject({ top: 99, height: 352, bottom: 451 });
});
