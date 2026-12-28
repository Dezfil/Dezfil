import { act, useState } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it } from "vitest";
import type { MapWidget, WidgetSelection } from "@/lib/widgets";
import { HostElement, installDomHost } from "../testing/dom-host";
import { WidgetRail } from "./WidgetRail";

/**
 * Where the focus goes when a widget's menu goes. On a published map its one
 * row is Clear selection, and choosing it takes the menu away with its button.
 */

const widget = { id: "racks", type: "category", layerId: "stops", title: "Racks", field: "kind", agg: "count", aggField: null, unit: null, note: null, format: null, visible: true } as MapWidget;
const picked: WidgetSelection = { widgetId: "racks", kind: "exclude", values: ["bus"] };
let host: ReturnType<typeof installDomHost>;
let root: ReturnType<typeof createRoot>;
const proto = HostElement.prototype as unknown as { getBoundingClientRect?: () => object };

beforeEach(() => {
  host = installDomHost();
  Object.assign(host.window, { innerWidth: 1440, innerHeight: 1000 });
  proto.getBoundingClientRect = () => ({ top: 200, left: 300, bottom: 224, right: 324, width: 24, height: 24 });
  root = createRoot(host.document.body.appendChild(host.document.createElement("div")) as unknown as Element);
});
afterEach(() => {
  act(() => root.unmount());
  delete proto.getBoundingClientRect;
  host.uninstall();
});

function Published({ onDelete }: { onDelete?: () => void }) {
  const [selections, setSelections] = useState([picked]);
  return (
    <WidgetRail audience="reader" widgets={[widget]} values={null} selections={selections} onToggleCategory={() => {}} onBrush={() => {}}
      onClear={() => setSelections([])} onDelete={onDelete} />
  );
}
const button = () => host.document.querySelector('[aria-haspopup="menu"]');
function clear() {
  act(() => button()!.click());
  act(() => host.document.querySelectorAll('[role="menuitem"]').find((row) => row.textContent.includes("Clear selection"))!.click());
}

it("lands on the card once its last row took the menu away", () => {
  act(() => root.render(<Published />));
  clear();
  expect(button()).toBeNull();
  const on = host.document.activeElement;
  expect([on?.isConnected, on?.getAttribute("data-widget-card")]).toEqual([true, "category"]);
});

it("stays on the menu's button where the menu has more rows", () => {
  act(() => root.render(<Published onDelete={() => {}} />));
  clear();
  expect(host.document.activeElement).toBe(button());
});
