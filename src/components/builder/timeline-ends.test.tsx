import { useEffect } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { LayerFilter } from "@/lib/viz";
import { aLayer, aMap } from "../testing/a-map";
import { mountForm } from "../testing/field-host";
import { useTimeline, type TimelineBarState } from "./use-timeline";

/** The strip knows a window in milliseconds and stores it in seconds. An end
 * that nobody moved keeps the bound it has: the last moment of a day. */

const when = (min: string | null, max: string | null): LayerFilter => ({ kind: "timerange", field: "happened_at", min, max });
const EXTENT = { min: "2025-01-01T00:20:00", max: "2025-12-31T19:49:00" };
const at = (time: string) => Date.parse(`${time}Z`);
let page: ReturnType<typeof mountForm>;
beforeEach(() => {
  page = mountForm();
  vi.stubGlobal("fetch", vi.fn(async () => Response.json({ field: "happened_at", kind: "time", numeric: false, ...EXTENT, bins: [1] })));
});
afterEach(() => { page.unmount(); vi.unstubAllGlobals(); });

it.each([
  ["a day in the data", "2025-08-07T23:59:59.999999", at("2025-08-08T00:00:00") - 1],
  ["the last day, past its last row", "2025-12-31T23:59:59.999999", at(EXTENT.max)],
])("keeps the end of %s while the start moves", async (_, end, shown) => {
  const patch = vi.fn(async () => ({}));
  let bar: TimelineBarState | null = null;
  const map = aMap({ layers: [aLayer({ filters: [when("2025-08-01", end)] })], timeline: { layerId: "collisions", field: "happened_at", speed: 1 } });
  function Strip() {
    const timeline = useTimeline({ map, patchMap: vi.fn(), patchLayer: patch, preview: vi.fn() });
    useEffect(() => { bar = timeline.bar; });
    return null;
  }
  await page.render(<Strip />);
  await page.settle();
  await bar!.onSettle([at("2025-08-01T00:00:00"), shown]);
  expect(patch, "nothing has moved").not.toHaveBeenCalled();
  await bar!.onSettle([at("2025-08-02T06:00:00"), shown]);
  expect(patch).toHaveBeenLastCalledWith("collisions", { filters: [when("2025-08-02T06:00:00", end)] }, { skipRefresh: true });
  await bar!.onSettle([at(EXTENT.min), at("2025-08-05T12:00:00")]);
  expect(patch).toHaveBeenLastCalledWith("collisions", { filters: [when(null, "2025-08-05T12:00:00")] }, { skipRefresh: true });
});

it.each([
  ["a new window", ["2025-05-04", "2025-05-04"], ["2025-05-04", "2025-05-04"]],
  ["one that ends at the last day there is", ["2025-05-04", "2025-05-06"], ["2025-05-04", null]],
  ["a start that is moved, and the end nobody moved", ["2025-05-01", "2025-05-05"], [null, "2025-05-05T02:32:00"]],
  ["the first day of the stored window, which nobody moved", ["2025-05-03", "2025-05-04"], ["2025-05-02T10:36:00", "2025-05-04"]],
])("stores days for a column of days: %s", async (_, [from, to], [min, max]) => {
  vi.stubGlobal("fetch", vi.fn(async () => Response.json({ field: "happened_at", kind: "time", numeric: false, wholeDays: true,
    min: "2025-05-01T00:00:00", max: "2025-05-06T00:00:00", bins: [1] })));
  const patch = vi.fn(async () => ({}));
  let bar: TimelineBarState | null = null;
  const map = aMap({ layers: [aLayer({ filters: [when("2025-05-02T10:36:00", "2025-05-05T02:32:00")] })], timeline: { layerId: "collisions", field: "happened_at", speed: 1 } });
  function Strip() {
    const timeline = useTimeline({ map, patchMap: vi.fn(), patchLayer: patch, preview: vi.fn() });
    useEffect(() => { bar = timeline.bar; });
    return null;
  }
  await page.render(<Strip />);
  await page.settle();
  expect(bar!.days).toBe(true);
  await bar!.onSettle([at(`${from}T00:00:00`), at(`${to}T00:00:00`)]);
  expect(patch).toHaveBeenLastCalledWith("collisions", { filters: [when(min, max)] }, { skipRefresh: true });
});
