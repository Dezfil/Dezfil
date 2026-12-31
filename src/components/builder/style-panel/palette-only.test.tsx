import { act, useState } from "react";
import { createRoot } from "react-dom/client";
import { setImmediate } from "node:timers/promises";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { LayerField } from "@/lib/layer-service";
import type { CategoricalFill, FillPaint, QuantileFill } from "@/lib/style/style";
import { HostElement, installDomHost } from "../../testing/dom-host";
import { wire, type Wire } from "../../workflow-canvas/fetch-wire";
import { PaintControls } from "./PaintControls";
import { useStyleChannels } from "./use-style-channels";

/**
 * Another palette, or the same one reversed, on a paint whose values or
 * boundaries were chosen: the panel sends the paint it shows and takes it
 * back in other colors. It never asks for the values again, which could
 * choose others. Seeded defect: a palette change that computed the
 * categories anew.
 */

const cleanups: (() => void)[] = [];
afterEach(() => { cleanups.splice(0).forEach((cleanup) => cleanup()); vi.unstubAllGlobals(); });
const flush = async (work: () => void) => act(async () => { work(); await setImmediate(); });

const FILL = "/api/layers/layer/fill";
const RECOLOR = "/api/layers/layer/recolor";
const grey = { r: 120, g: 130, b: 150, a: 0.55 };
const color = (r: number) => ({ r, g: 0, b: 0, a: 1 });
const kinds: CategoricalFill = {
  type: "categorical", attribute: "kind", palette: "bold", other: grey,
  map: [{ value: "park", color: color(1) }, { value: "wood", color: color(2) }],
};
const own: QuantileFill = {
  type: "quantile", attribute: "n", palette: "blues", method: "custom", baseMethod: "equal", breaks: [2, 5], colors: [color(1), color(2), color(3)],
};
const fields = [{ name: "kind", type: "VARCHAR", numeric: false }, { name: "n", type: "BIGINT", numeric: true }] as unknown as LayerField[];

function mount(first: FillPaint) {
  const w: Wire = wire(); vi.stubGlobal("fetch", w.fetch);
  const host = installDomHost();
  const container = host.document.createElement("div"); host.document.body.appendChild(container);
  const root = createRoot(container as unknown as Element);
  cleanups.push(() => { act(() => root.unmount()); host.uninstall(); });
  let shown = first;
  function Panel() {
    const [paint, setPaint] = useState(first);
    const { busy, classify, recolor } = useStyleChannels("layer");
    return <PaintControls paint={paint} fields={fields} viz={{ type: "points" }} disabled={busy} channel="Fill" constantFallback={color(9)}
      classify={(req) => classify({ ...req, method: "quantile" })} recolor={recolor} fetchStats={async () => null}
      onPaint={(next) => { shown = next; setPaint(next); }} />;
  }
  const props = (el: HostElement) => {
    const key = Object.keys(el).find((name) => name.startsWith("__reactProps$"))!;
    return (el as unknown as Record<string, Record<string, (e: unknown) => void>>)[key];
  };
  const button = (text: string) => container.querySelectorAll("button").find((b) => b.textContent.startsWith(text) || b.getAttribute("aria-label")?.startsWith(text))!;
  const posts = (path: string) => w.calls.filter((c) => c.method === "POST" && c.path === path).map((c) => c.body);
  return {
    start: () => flush(() => root.render(<Panel />)),
    open: () => flush(() => props(button("Choose fill palette")).onClick({})),
    pick: (name: string) => flush(() => props(button(name)).onClick({})),
    reverse: () => flush(() => props(container.querySelectorAll("input").find((i) => i.getAttribute("type") === "checkbox")!).onChange({ target: { checked: true } })),
    answer: (paint: FillPaint) => flush(() => w.pending("POST", RECOLOR)[0].ok(paint)),
    computed: () => posts(FILL),
    recolored: () => posts(RECOLOR),
    shown: () => shown,
  };
}

describe("a palette-level change", () => {
  it("colors the categories the panel shows, and does not choose them again", async () => {
    const panel = mount(kinds);
    await panel.start();
    await panel.open();
    await panel.pick("Tab10");
    expect(panel.computed()).toEqual([]);
    expect(panel.recolored()).toEqual([{ paint: kinds, palette: "tab10" }]);
    const anew = { ...kinds, palette: "tab10", map: kinds.map.map((entry) => ({ ...entry, color: color(7) })) };
    await panel.answer(anew);
    expect(panel.shown()).toEqual(anew);
    await panel.open();
    await panel.reverse();
    expect(panel.computed()).toEqual([]);
    expect(panel.recolored()[1]).toEqual({ paint: anew, reversed: true });
  });

  it("keeps the boundaries somebody set, also in a palette of their own", async () => {
    const panel = mount(own);
    await panel.start();
    await panel.open();
    await panel.pick("Viridis");
    expect(panel.computed()).toEqual([]);
    expect(panel.recolored()).toEqual([{ paint: own, palette: "viridis" }]);
  });
});
