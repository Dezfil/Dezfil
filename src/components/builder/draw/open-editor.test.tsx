import type { ReactNode } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { drawnMap, type DrawnMap } from "@/lib/test-support/drawn-map";
import type { MapWidget } from "@/lib/widgets";
import type { HostElement } from "../../testing/dom-host";
import { drawingPage, type Beside, type DrawingPage } from "../../testing/drawing-page";
import { useWidgetListActions } from "../use-widget-list-actions";
import { WidgetsTabHost as WidgetsTab } from "../../testing/widgets-tab";

/**
 * Two people on one map: a widget's editor stands open while a drawing is
 * begun on the map that the other one has changed meanwhile. With something
 * typed in the editor the page stops there. With nothing typed it goes on, and
 * the editor shows what the widget has by now. Either way the other person's
 * words stay.
 */

vi.mock("../../widgets/SortableCards", () => ({
  SortableCards: ({ ids, render }: { ids: string[]; render: (id: string, floating: boolean) => ReactNode }) => ids.map((id) => <div key={id}>{render(id, false)}</div>),
}));

const note: MapWidget = { id: "w1", type: "note", layerId: null, title: "About", field: null, agg: "count", aggField: null, unit: null, format: null, note: "Old words", visible: true };

function Widgets({ map, setMap, mutations: { patchMap, truthSeqRef, mapFieldEditedAtRef } }: Beside) {
  const { apply } = useWidgetListActions({ map, visibleWidgets: map.widgets, setMap, patchMap, truthSeqRef, mapFieldEditedAtRef, setTab: () => {}, drafts: { show() {}, discard() {} } });
  return <WidgetsTab map={map} onChange={apply} onPublishedToggle={() => {}} />;
}

let on: DrawnMap, page: DrawingPage;
const change = async (account: string, widgets: MapWidget[]) => {
  const { status } = await on.call(account, on.route.map, { id: on.mapId }, "PATCH", { body: { widgets }, headers: { "X-Edit-Revision": on.revision() } });
  expect(status).toBe(200);
};
const stored = async () => (await on.call<{ widgets: MapWidget[]; layers: unknown[] }>("ada", on.route.map, { id: on.mapId }, "GET")).body;
const props = (element: HostElement) => (element as unknown as Record<string, { onChange: (event: object) => void }>)[Object.keys(element).find((name) => name.startsWith("__reactProps$"))!];
const press = (name: string) => page.do(() => page.all("button").find(({ textContent }) => textContent === name)!.click());
const point = async (at: [number, number]) => {
  await page.do(() => page.tool("point"));
  await page.do(() => page.click(at));
};
const typeTitle = () => page.do(() => props(page.all("[data-widget-form]")[0].querySelector("input")!).onChange({ target: { value: "My title" } }));
const waiting = () => page.shown.draw.session.waiting.length;

beforeEach(async () => {
  on = await drawnMap();
  await change("ada", [note]);
  page = await drawingPage("ada", on.mapId, Widgets);
});
afterEach(async () => { page.close(); vi.restoreAllMocks(); vi.unstubAllGlobals(); await on.close(); });

it("a drawing begun beside an editor with typed text leaves the other person's words as they are", async () => {
  await page.do(() => page.all("[data-widget-head]")[0].click());
  await typeTitle();
  await change("bob", [{ ...note, note: "New words" }]);
  await point([20, 20]);
  // The shape is kept, and the page stops as at any other refused change.
  expect([page.shown.mutations.stale, waiting()]).toEqual([true, 1]);
  await press("Save");
  expect((await stored()).widgets).toEqual([{ ...note, note: "New words" }]);
  await page.recover();
  expect([waiting(), (await stored()).layers.length]).toEqual([0, 1]);
});

it("a drawing begun beside an editor nobody typed in goes on, and the editor then saves on the other person's words", async () => {
  await page.do(() => page.all("[data-widget-head]")[0].click());
  await change("bob", [{ ...note, note: "New words" }]);
  await point([20, 20]);
  expect([page.shown.mutations.stale, waiting(), (await stored()).layers.length]).toEqual([false, 0, 1]);
  await typeTitle();
  await press("Save");
  expect((await stored()).widgets).toEqual([{ ...note, title: "My title", note: "New words" }]);
});

it("goes on where no editor is open, also while the shape itself had to wait", async () => {
  await change("bob", [{ ...note, note: "New words" }]);
  page.lose("POST /api/maps/");
  await point([20, 20]);
  expect([page.shown.mutations.stale, waiting(), (await stored()).layers.length]).toEqual([false, 0, 1]);
  expect(page.shown.map!.widgets[0].note).toBe("New words");
});
