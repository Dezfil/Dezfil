import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it } from "vitest";
import type { Layer } from "@/lib/metadata/maps";
import { aLayer, aMap } from "../../testing/a-map";
import { installDomHost, type HostElement } from "../../testing/dom-host";
import { RAIL_TABS } from "../builder-shell-state";
import { CollapsibleSection } from "../CollapsibleSection";
import { SliderRow } from "../style-panel/rows";
import { layerFieldChanges, mapChanges } from "./map-changes";
import { LayerFields, NOTHING_UNSAVED, tabsWithDots, UnsavedField, UnsavedLayer, UnsavedMapProvider, type UnsavedOnMap } from "./marks";

let host: ReturnType<typeof installDomHost>;
let root: ReturnType<typeof createRoot>;
let page: HostElement;
beforeEach(() => {
  host = installDomHost();
  page = host.document.createElement("div");
  host.document.body.appendChild(page);
  root = createRoot(page as unknown as Element);
});
afterEach(() => { act(() => root.unmount()); host.uninstall(); });

const refused = (layer: Layer): UnsavedOnMap => ({
  ...NOTHING_UNSAVED,
  changes: mapChanges({ saved: aMap(), held: aMap({ layers: [layer] }), typed: {}, open: null }),
  layers: new Map([[layer.id, { before: aLayer(), after: layer, fields: layerFieldChanges(aLayer(), layer) }]]),
});
const section = "Visualization";
const owns = ["viz.type", "style.opacity", "style.pointRadius"];
function Panel({ layer, state, children }: { layer: Layer; state: UnsavedOnMap; children?: ReactNode }) {
  return (
    <UnsavedMapProvider value={state}>
      <p><UnsavedLayer id={layer.id} /></p>
      <LayerFields layer={layer}>
        <CollapsibleSection layerId={layer.id} name={section} label={section} owns={owns}>
          <div data-row="opacity"><SliderRow label="Layer opacity" field="style.opacity" value={1} min={0} max={1} step={0.1} onChange={() => {}} /></div>
          {children}
        </CollapsibleSection>
      </LayerFields>
    </UnsavedMapProvider>
  );
}
const show = (node: ReactNode) => act(async () => root.render(node));
const marks = (within: string) => page.querySelector(within)!.querySelectorAll("[data-unsaved]").length;
const HEADING = "button[aria-expanded]";
const styled = (style: Partial<Layer["style"]>) => aLayer({ style: { ...aLayer().style, ...style } });

it("marks nothing while nothing was refused", async () => {
  const layer = styled({ opacity: 0.5 });
  await show(<Panel layer={layer} state={NOTHING_UNSAVED} />);
  expect(page.querySelectorAll("[data-unsaved]")).toHaveLength(0);
});

it("marks the layer and the setting that changed, and the heading only for what has no mark of its own", async () => {
  const layer = styled({ opacity: 0.5 });
  await show(<Panel layer={layer} state={refused(layer)} />);
  expect([marks("p"), marks('[data-row="opacity"]'), marks(HEADING)]).toEqual([1, 1, 0]);
  // A setting this section holds without a row for it.
  const drawn = aLayer({ viz: { type: "heatmap", radiusPx: 1, intensity: 1, weight: null } });
  await show(<Panel layer={drawn} state={refused(drawn)} />);
  expect([marks('[data-row="opacity"]'), marks(HEADING)]).toEqual([0, 1]);
});

it("moves the mark to the heading while the section is folded over it", async () => {
  const layer = styled({ opacity: 0.5 });
  await show(<Panel layer={layer} state={refused(layer)} />);
  const toggle = () => act(async () => page.querySelector(HEADING)!.click());
  await toggle();
  expect([page.querySelector('[data-row="opacity"]'), marks(HEADING)]).toEqual([null, 1]);
  await toggle();
  expect([marks('[data-row="opacity"]'), marks(HEADING)]).toEqual([1, 0]);
});

it("asks for the presence of a setting that a list adds, not for each part of it", async () => {
  const scale = { attribute: "n", domain: [0, 1] as [number, number], range: [0, 9] as [number, number] };
  const layer = styled({ heightBy: scale });
  await show(<Panel layer={layer} state={refused(layer)}>
    <i data-row="by"><UnsavedField field={["style.heightBy?", "style.heightBy.attribute"]} /></i>
    <i data-row="max"><UnsavedField field="style.heightBy.range" /></i>
  </Panel>);
  expect([marks('[data-row="by"]'), marks('[data-row="max"]')]).toEqual([1, 0]);
});

it("puts a dot on every tab that holds something unsaved, and says so", () => {
  const { changes } = refused(aLayer({ legendTitle: "Crashes", visible: false }));
  expect(tabsWithDots(RAIL_TABS, changes).map((t) => t.name)).toEqual(["Layers, unsaved changes", undefined, undefined, "Legend, unsaved changes"]);
});
