import { act, useState } from "react";
import { createRoot } from "react-dom/client";
import { setImmediate } from "node:timers/promises";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { FieldStats, LayerField } from "@/lib/layer-service";
import type { CategoricalFill, ContinuousFill, FillPaint, QuantileFill } from "@/lib/style/style";
import { HostElement, installDomHost } from "../../testing/dom-host";
import { wire, type Wire } from "../../workflow-canvas/fetch-wire";
import { PaintControls } from "./PaintControls";
import { useStyleChannels } from "./use-style-channels";

/**
 * Another palette, or the same one reversed: the panel sends the paint it
 * shows and takes it back in other colors, whichever way its values, its
 * boundaries or its range came about. It never asks for them again, which
 * could choose others once the rows or the filters have changed. Seeded
 * defect: a palette change that computed the paint anew.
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
const smooth: ContinuousFill = {
  type: "continuous", attribute: "n", palette: "blues", domain: [1, 100], clamp: [2, 50], log: true, stops: [color(1), color(2)],
};
/** What the panel is told of the column, whose rows have changed since. */
const NOW = { kind: "numeric", min: 0, max: 900, mean: 30, bins: [1, 2, 3] } as unknown as FieldStats;
const fields = [{ name: "kind", type: "VARCHAR", numeric: false }, { name: "n", type: "BIGINT", numeric: true }] as unknown as LayerField[];

const fetchStats = async () => NOW;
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
      classify={(req) => classify({ ...req, method: "quantile" })} recolor={recolor} fetchStats={fetchStats}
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
    classes: (count: number) => flush(() => props(container.querySelectorAll("select").find((i) => i.getAttribute("aria-label") === "Steps")!).onChange({ target: { value: String(count) } })),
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

  it.each<[string, QuantileFill]>([
    ["set by hand", own],
    ...(["quantile", "equal", "natural"] as const).map((method) => [`made by ${method}`, { ...own, method, baseMethod: undefined, classes: 5 }] as [string, QuantileFill]),
  ])("keeps the boundaries %s, in another palette and reversed", async (_how, paint) => {
    const panel = mount(paint);
    await panel.start();
    await panel.open();
    await panel.pick("Viridis");
    expect(panel.computed()).toEqual([]);
    expect(panel.recolored()).toEqual([JSON.parse(JSON.stringify({ paint, palette: "viridis" }))]);
    await panel.answer({ ...paint, palette: "viridis" });
    await panel.open();
    await panel.reverse();
    expect(panel.computed()).toEqual([]);
    expect(panel.recolored()[1]).toMatchObject({ paint: { palette: "viridis", breaks: [2, 5] }, reversed: true });
  });

  it("keeps the ends of a continuous scale, with its limits and its log setting", async () => {
    const panel = mount(smooth);
    await panel.start();
    await panel.open();
    await panel.pick("Viridis");
    expect(panel.computed()).toEqual([]);
    expect(panel.recolored()).toEqual([{ paint: smooth, palette: "viridis" }]);
    const anew = { ...smooth, palette: "viridis", stops: [color(5), color(6)] };
    await panel.answer(anew);
    expect(panel.shown()).toEqual(anew);
  });

  it("starts a middle at the average, as a new scale does, and keeps it", async () => {
    const panel = mount(smooth);
    await panel.start();
    await panel.open();
    await panel.pick("RdBu");
    await panel.answer({ ...smooth, palette: "rdbu", center: 10 });
    expect(panel.shown()).toEqual({ ...smooth, palette: "rdbu", center: 30 });
    await panel.open();
    await panel.pick("Berlin");
    await panel.answer({ ...smooth, palette: "berlin", center: 30 });
    expect(panel.shown()).toMatchObject({ palette: "berlin", center: 30 });
  });

  it("keeps a middle that was set beside the average", async () => {
    const panel = mount({ ...smooth, palette: "rdbu", center: 7 });
    await panel.start();
    await panel.open();
    await panel.pick("Berlin");
    await panel.answer({ ...smooth, palette: "berlin", center: 7 });
    expect(panel.shown()).toMatchObject({ palette: "berlin", center: 7 });
  });

  it("computes the boundaries anew for another number of classes", async () => {
    const panel = mount({ ...own, method: "quantile" });
    await panel.start();
    await panel.open();
    await panel.classes(4);
    expect(panel.recolored()).toEqual([]);
    expect(panel.computed()).toMatchObject([{ attribute: "n", classes: 4, palette: "blues" }]);
  });
});
