import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Layer } from "@/lib/metadata/maps";
import { timeFilterLines } from "@/lib/closed-timeline";
import type { LayerFilter } from "@/lib/viz";
import { aLayer, aMap } from "../testing/a-map";
import { mountForm } from "../testing/field-host";
import { ClosedTimeline } from "./ClosedTimeline";
import { useTimeFilterLines } from "./use-time-filter-lines";

/**
 * A timeline that is closed keeps filtering its layer: the window is the
 * layer's own filter. Nothing on the map said so, and the way back was deep
 * in the layer's panel.
 */

const when = (min: string | null, max: string | null, field = "happened_at"): LayerFilter => ({ kind: "timerange", field, min, max });
const north: LayerFilter = { kind: "values", field: "area", values: ["north"] };
const lines = (filters: LayerFilter[], over: Partial<Layer> = {}, timeline: { layerId: string; field: string; speed: number } | null = null) =>
  timeFilterLines(aMap({ layers: [aLayer({ filters, ...over })], timeline }));
const dates = (...filters: LayerFilter[]) => lines(filters).map((line) => line.dates);

describe("what a closed timeline leaves on the map", () => {
  it("is named by the dates that show", () => {
    expect(dates(when("2025-02-14T00:00:00", null))).toEqual(["dates from 14 Feb 2025"]);
    expect(dates(when(null, "2025-03-03"))).toEqual(["dates until 3 Mar 2025"]);
    expect(dates(when("2025-02-14T09:36:12", "2025-03-03T18:00:00"))).toEqual(["dates from 14 Feb 2025, 09:36 to 3 Mar 2025, 18:00"]);
  });

  it("ends with the day where the end is all of it, and at midnight where it is that", () => {
    const until = (max: string, type?: string) => timeFilterLines(aMap({ layers: [aLayer({ filters: [when(null, max)] })] }), () => type)[0].dates;
    expect(until("2025-08-07T23:59:59.999999")).toBe("dates until 7 Aug 2025");
    expect(until("2025-08-07", "TIMESTAMP")).toBe("dates until 7 Aug 2025, 00:00");
    expect(until("2025-08-07", "DATE")).toBe("dates until 7 Aug 2025");
    expect(dates(when("2025-08-07", "2025-08-07T23:59:59.999999"))).toEqual(["dates from 7 Aug 2025 to 7 Aug 2025"]);
  });

  it("names days for a column of days, as the timeline and the filter's boxes do", () => {
    const line = (min: string, max: string) => timeFilterLines(aMap({ layers: [aLayer({ filters: [when(min, max)] })] }), () => "DATE")[0].dates;
    expect(line("2025-05-02T10:36:20", "2025-05-05T02:32:40")).toBe("dates from 3 May 2025 to 5 May 2025");
    expect(line("2025-05-02", "2025-05-02")).toBe("dates from 2 May 2025 to 2 May 2025");
  });

  it("names the seconds only where the window is short", () => {
    expect(dates(when("2025-02-14T09:36:12", "2025-02-14T09:36:40"))).toEqual(["dates from 14 Feb 2025, 09:36:12 to 14 Feb 2025, 09:36:40"]);
  });

  it("names the column where a layer has two time filters", () => {
    expect(dates(when("2025-02-14", null), north, when(null, "2025-03-03", "closed_at"))).toEqual([
      "dates from 14 Feb 2025 in Happened at", "dates until 3 Mar 2025 in Closed at"]);
  });

  it("is nothing where all dates show, where the timeline is open, or where the layer is hidden", () => {
    const narrowed = when("2025-02-14", null);
    expect(lines([when(null, null), north])).toEqual([]);
    expect(lines([narrowed], {}, { layerId: "collisions", field: "happened_at", speed: 1 })).toEqual([]);
    expect(lines([narrowed], { visible: false })).toEqual([]);
    expect(lines([narrowed], {}, { layerId: "another", field: "happened_at", speed: 1 })).toHaveLength(1);
  });

  it("cannot be opened where the layer is drawn as cells, which have no timeline", () => {
    const narrowed = [when("2025-02-14", null)];
    expect(lines(narrowed)[0].opens).toBe(true);
    expect(lines(narrowed, { viz: { type: "hexbin", cellKm: 1, aggregate: { fn: "count" } } })[0].opens).toBe(false);
  });
});

describe("the line on the map", () => {
  let page: ReturnType<typeof mountForm>;
  beforeEach(() => { page = mountForm(); });
  afterEach(() => { page.unmount(); vi.unstubAllGlobals(); });

  it("asks for the column's type only where an end stands at midnight, and once", async () => {
    const asked = vi.fn(async () => Response.json({ styling: [], geometryColumns: [], filterable: [
      { name: "happened_at", type: "TIMESTAMP", numeric: false, kind: "time" }, { name: "day", type: "DATE", numeric: false, kind: "time" }] }));
    vi.stubGlobal("fetch", asked);
    function Lines({ filters }: { filters: LayerFilter[] }) {
      return <ClosedTimeline lines={useTimeFilterLines(aMap({ layers: [aLayer({ filters })] }))} onOpen={vi.fn()} onFilters={vi.fn()} />;
    }
    const words = async (...filters: LayerFilter[]) => {
      await page.render(<Lines filters={filters} />);
      await page.settle();
      return page.main.textContent;
    };
    expect(await words(when("2025-02-14", "2025-08-07T23:59:59.999999"))).toContain("dates from 14 Feb 2025 to 7 Aug 2025.");
    expect(asked).not.toHaveBeenCalled();
    expect(await words(when(null, "2025-08-07"))).toContain("dates until 7 Aug 2025, 00:00.");
    expect(await words(when(null, "2025-08-07", "day"))).toContain("dates until 7 Aug 2025.");
    expect(asked).toHaveBeenCalledTimes(1);
  });

  it("opens the timeline again, and gives all dates back without touching another filter", async () => {
    const onOpen = vi.fn(), onFilters = vi.fn(async () => true);
    const layer = aLayer({ filters: [north, when("2025-02-14", "2025-03-03")] });
    await page.render(<ClosedTimeline lines={timeFilterLines(aMap({ layers: [layer] }))} onOpen={onOpen} onFilters={onFilters} />);
    expect(page.main.textContent).toContain("Collisions shows only dates from 14 Feb 2025 to 3 Mar 2025.");
    await page.press(page.button("Open timeline"));
    expect(onOpen).toHaveBeenCalledWith("collisions", "happened_at");
    await page.press(page.button("Show all dates"));
    expect(onFilters).toHaveBeenCalledWith(layer, [north, when(null, null)]);
  });
});
