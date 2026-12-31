import { Fragment, useState, type ReactNode } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { MapWidget, WidgetType } from "@/lib/widgets";
import { aLayer, aMap } from "../../testing/a-map";
import { HostElement } from "../../testing/dom-host";
import { mountForm } from "../../testing/field-host";
import { WidgetsTabHost as WidgetsTab } from "../../testing/widgets-tab";

// The rows' drag sorting measures laid-out boxes this host does not draw.
vi.mock("../../widgets/SortableCards", () => ({ SortableCards: ({ ids, render }: { ids: string[]; render: (id: string, floating: boolean) => ReactNode }) => ids.map((id) => <Fragment key={id}>{render(id, false)}</Fragment>) }));

/** Which columns the editor of a widget offers, and what it says where a layer
 * has none that fits. */

const FIELDS: Record<string, { name: string; type: string; kind: string }[]> = {
  districts: [{ name: "name", type: "VARCHAR", kind: "text" }, { name: "names", type: 'STRUCT("primary" VARCHAR)', kind: "text" }, { name: "waits", type: "INTERVAL[]", kind: "text" }, { name: "waited", type: "INTERVAL", kind: "text" }],
  stops: [{ name: "riders", type: "BIGINT", kind: "numeric" }],
  moments: [{ name: "at", type: "TIMESTAMP", kind: "time" }, { name: "tags", type: "VARCHAR[]", kind: "text" }],
};
const layers = Object.keys(FIELDS).map((id) => aLayer({ id, name: id }));
const proto = HostElement.prototype as unknown as Record<string, unknown>;
let page: ReturnType<typeof mountForm>;
let answers: (() => void)[];
beforeEach(() => {
  page = mountForm();
  proto.getBoundingClientRect = () => ({ top: 200, left: 300, bottom: 224, right: 324, width: 24, height: 24 });
  answers = [];
  vi.stubGlobal("fetch", vi.fn((url: string) => new Promise((answer) => {
    answers.push(() => answer(Response.json({ filterable: FIELDS[/layers\/(\w+)\//.exec(url)![1]] })));
  })));
});
afterEach(() => { page.unmount(); delete proto.getBoundingClientRect; vi.unstubAllGlobals(); });

function Tab({ first = [] }: { first?: MapWidget[] }) {
  const [widgets, setWidgets] = useState(first);
  return <WidgetsTab map={aMap({ layers, widgets })} onChange={setWidgets} onPublishedToggle={() => {}} focus={first.length ? { id: first[0].id, nonce: 1 } : null} />;
}
const read = async () => { for (const answer of answers.splice(0)) answer(); await page.settle(); };
const add = async (type: WidgetType, layer: string) => {
  await page.render(<Tab />);
  await page.press(page.one("[data-add-widget-row]"));
  await page.press(page.one(`[data-add-type="${type}"]`));
  await choose("Layer", layer);
};
const field = (name: string) => page.all("label").find((label) => label.textContent.startsWith(name));
const choose = async (name: string, value: string) => page.type(field(name)!.querySelector("select")!, value);
/** What the list under a name offers, and undefined where there is no list. */
const offered = (name: string) => field(name)?.querySelector("select")?.querySelectorAll("option").map((option) => option.textContent);
const says = () => page.all("[data-no-column]").map((line) => line.textContent);

it("says that a layer has no numbers, and shows no empty list", async () => {
  await add("histogram", "districts");
  // Nobody knows yet.
  expect(says()).toEqual([]);
  await read();
  expect(says()).toEqual(["This layer has no column with numbers. Choose another layer."]);
  expect(offered("Field")).toBeUndefined();
  await choose("Layer", "stops");
  await read();
  expect([says(), offered("Field")]).toEqual([[], ["Choose a field…", "riders"]]);
});

it("says it for a number and for what categories are ranked by", async () => {
  await add("formula", "districts");
  await read();
  // The number of rows needs no column.
  expect(says()).toEqual([]);
  await choose("Aggregate", "sum");
  expect(says()).toEqual(["This layer has no column with numbers. Choose another layer."]);
  await page.press(page.one('[data-add-type="category"]'));
  await choose("Rank by", "avg");
  expect(says()).toEqual(["This layer has no column with numbers. Choose another layer."]);
});

it("offers no column of lists or rows to group by, and says where nothing else is left", async () => {
  await add("category", "districts");
  await read();
  expect(offered("Group by")).toEqual(["Choose a field…", "name", "waited"]);
  await choose("Layer", "moments");
  await read();
  expect([offered("Group by"), says()]).toEqual([undefined, ["This layer has no column to group by. Choose another layer."]]);
});

it("keeps the column a widget has", async () => {
  await page.render(<Tab first={[{ id: "w", type: "category", layerId: "districts", title: "By names", field: "names", agg: "count", aggField: null, unit: null, note: null, format: null, visible: true }]} />);
  await read();
  expect(offered("Group by")).toEqual(["Choose a field…", "name", "names", "waited"]);
});
