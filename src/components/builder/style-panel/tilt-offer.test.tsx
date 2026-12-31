import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Layer } from "@/lib/metadata/maps";
import type { LayerViz } from "@/lib/viz";
import { closePrivateState } from "../../auth/private-state";
import { aLayer } from "../../testing/a-map";
import { mountForm } from "../../testing/field-host";
import type { LayerRenderData } from "../render-data";
import { StylePanel } from "../StylePanel";

/**
 * A height that nobody sees yet. On a flat map a raised shape only turns
 * darker, so choosing a height seemed to do nothing. The panel says why and
 * offers to tilt the map, which never moves by itself.
 */

let page: ReturnType<typeof mountForm>;
beforeEach(() => {
  page = mountForm();
  vi.stubGlobal("fetch", vi.fn(async () => Response.json({ styling: [], filterable: [{ name: "floors", type: "DOUBLE", numeric: true, kind: "number" }], geometryColumns: ["geometry"] })));
});
afterEach(() => { page.unmount(); closePrivateState(); vi.unstubAllGlobals(); });

const shapes = { layerId: "a", ok: true, mode: "inline", featureCount: 1, geometryType: "POLYGON", geojson: { type: "FeatureCollection", features: [] } } as unknown as LayerRenderData;
const raised = { ...aLayer().style, heightBy: { attribute: "floors", domain: [0, 9] as [number, number], range: [0, 900] as [number, number] } };
const cells: LayerViz = { type: "grid", cellKm: 1, aggregate: { fn: "count" }, elevation: { aggregate: { fn: "count" }, height: 900 } };

async function open(layer: Partial<Layer>, pitch: number) {
  const onPitch = vi.fn(), nothing = () => {};
  await page.render(<StylePanel layer={aLayer(layer)} render={shapes} pitch={pitch} onPitch={onPitch} onStyle={nothing} onTooltip={nothing} onPopup={nothing} onViz={nothing} onFilters={async () => true} />);
  await page.settle();
  return onPitch;
}
const offer = () => page.all("button").find((button) => button.textContent === "Tilt the map");

describe("the offer to tilt the map", () => {
  it.each<[string, Partial<Layer>]>([["shapes that rise", { style: raised }], ["cells that rise", { viz: cells }]])("comes with %s on a flat map, says why, and tilts only when pressed", async (_what, layer) => {
    const onPitch = await open(layer, 0);
    expect(offer()?.parentElement?.textContent).toContain("Heights are hard to see on a flat map.");
    expect(onPitch).not.toHaveBeenCalled();
    offer()!.click();
    expect(onPitch).toHaveBeenCalledWith(55, true);
  });

  it("is not there where the map is tilted, or nothing rises", async () => {
    await open({ style: raised }, 30);
    expect(offer()).toBeUndefined();
    await open({}, 0);
    expect(offer()).toBeUndefined();
  });
});
