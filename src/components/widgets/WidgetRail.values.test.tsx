import { act } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { WidgetValue } from "@/lib/widget-service";
import type { MapWidget, WidgetSelection } from "@/lib/widgets";
import { HostElement } from "../testing/dom-host";
import { mountForm } from "../testing/field-host";
import { WidgetRail } from "./WidgetRail";

/** What a widget's card says of its values: a category in words, and a range
 * over whole numbers in whole numbers, by the pointer and by the arrow keys. */

const widget = (type: "category" | "histogram") => ({ id: "w", type, layerId: "rides", title: "Hour of day", field: "hour", agg: "count", aggField: null, unit: null, note: null, format: null, visible: true }) as MapWidget;
const hours = (whole?: boolean): WidgetValue => ({ id: "w", type: "histogram", domain: { min: 0, max: 23 }, ...(whole === undefined ? null : { whole }), bins: Array(20).fill(3) }) as WidgetValue;
const proto = HostElement.prototype as unknown as { getBoundingClientRect?: () => object };
const onBrush = vi.fn(), onToggle = vi.fn();
let page: ReturnType<typeof mountForm>;
let listening: Map<string, (event: object) => void>;

beforeEach(() => {
  page = mountForm();
  listening = new Map();
  proto.getBoundingClientRect = () => ({ left: 0, width: 230, top: 0, height: 40 });
  Object.assign(window, {
    addEventListener: (type: string, heard: (event: object) => void) => { listening.set(type, heard); },
    removeEventListener: (type: string) => { listening.delete(type); },
  });
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  onBrush.mockReset(); onToggle.mockReset();
});
afterEach(() => { vi.useRealTimers(); page.unmount(); delete proto.getBoundingClientRect; });

const show = (type: "category" | "histogram", value: WidgetValue, selections: WidgetSelection[] = []) => page.render(
  <WidgetRail audience="reader" widgets={[widget(type)]} values={{ widgets: [value], layers: [] }} selections={selections}
    onToggleCategory={onToggle} onBrush={onBrush} onClear={() => {}} />);
const handle = (end: "start" | "end") => page.button(`Hour of day range ${end}`);
const drag = async (end: "start" | "end", ...to: number[]) => {
  await act(async () => page.props(handle(end)).onPointerDown?.({ preventDefault() {} }));
  for (const clientX of to) await act(async () => listening.get("pointermove")!({ clientX }));
  return async () => act(async () => listening.get("pointerup")!({ clientX: to.at(-1) }));
};
const range = () => page.all("span").map((span) => span.textContent).find((text) => text.includes(" – "));

it("keeps a range over whole numbers whole while a handle is dragged and once it is let go", async () => {
  await show("histogram", hours(true));
  const release = await drag("start", 104);
  expect(range()).toBe("10 – 23");
  await release();
  expect(onBrush.mock.calls).toEqual([["w", 10, 23]]);
});

it("moves by whole numbers with the arrow keys", async () => {
  await show("histogram", hours(true));
  await page.key(handle("end"), "ArrowLeft");
  expect(range()).toBe("0 – 22");
  await page.key(handle("end"), "ArrowLeft");
  await act(async () => { vi.advanceTimersByTime(700); });
  expect(onBrush.mock.calls).toEqual([["w", 0, 21]]);
});

it("leaves a range over other numbers as fine as it was", async () => {
  await show("histogram", hours(false));
  await (await drag("start", 104))();
  expect(onBrush.mock.calls).toEqual([["w", 10.4, 23]]);
});

it("says a category by its words, and names it by its value", async () => {
  await show("category", { id: "w", type: "category", categories: [{ value: "00:10:00", label: "10 minutes", n: 4 }, { value: "bus", n: 2 }], other: null } as WidgetValue);
  const names = page.all("span[title]").map((name) => [name.textContent, name.getAttribute("title")]);
  expect(names).toEqual([["10 minutes", "10 minutes"], ["bus", "bus"]]);
  await page.press(page.all("[data-active]")[0]);
  expect(onToggle).toHaveBeenCalledWith("w", "00:10:00");
});
