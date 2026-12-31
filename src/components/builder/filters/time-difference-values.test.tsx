import { useState } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { LayerField } from "@/lib/layer-fields";
import type { LayerFilter } from "@/lib/viz";
import { closePrivateState } from "../../auth/private-state";
import { aLayer } from "../../testing/a-map";
import { mountForm } from "../../testing/field-host";
import { FilterSection } from "../FilterSection";

/** The values of a time difference are listed in the words of the tooltips
 * and the pop-ups. What is stored is the engine's text, which the filter
 * compares with. */
const VALUES = ["01:30:00", "18:00:00", "1 day 02:00:00", "00:05:00", "00:10:00", "00:15:00", "00:20:00", "00:25:00", "00:30:00"];
const field = (type: string) => ({ name: "wait", type, numeric: false, kind: "text" }) as LayerField;
let page: ReturnType<typeof mountForm>;
let saved: LayerFilter[][];
beforeEach(() => {
  page = mountForm();
  saved = [];
  vi.stubGlobal("fetch", vi.fn(async () => Response.json({ field: "wait", kind: "text", numeric: false, values: VALUES, truncated: false })));
});
afterEach(() => { page.unmount(); closePrivateState(); vi.unstubAllGlobals(); });

function Section({ type, read = true }: { type: string; read?: boolean }) {
  const [filters, setFilters] = useState<LayerFilter[]>([{ field: "wait", kind: "values", values: ["18:00:00"] }]);
  return <FilterSection layer={aLayer({ filters })} fields={read ? [field(type)] : []}
    onFilters={async (next) => { saved.push(next); setFilters(next); return true; }} />;
}
const open = async (type: string) => { await page.render(<Section type={type} />); await page.settle(); };
const rows = () => page.all("label").map((row) => row.textContent);
const search = (text: string) => page.type(page.one('input[aria-label="Search wait values"]'), text);

it("lists time differences in words, and stores them as they are", async () => {
  await open("INTERVAL");
  expect(rows().slice(0, 4)).toEqual(["1 hour 30 minutes", "18 hours", "1 day 2 hours", "5 minutes"]);
  await page.props(page.all('input[type="checkbox"]')[0]).onChange?.({ target: { checked: true } });
  await page.settle();
  expect(saved).toEqual([[{ field: "wait", kind: "values", values: ["01:30:00", "18:00:00"] }]]);
  await page.render(<Section type="INTERVAL" read={false} />);
  expect(rows()[0], "while the layer's columns are read again").toBe("1 hour 30 minutes");
});

it("finds them by their words and by the text they are stored in", async () => {
  await open("INTERVAL");
  await search("day");
  expect(rows()).toEqual(["1 day 2 hours"]);
  await search("01:30");
  expect(rows()).toEqual(["1 hour 30 minutes"]);
});

it("leaves a time of day as it is", async () => {
  await open("TIME");
  expect(rows()[0]).toBe("01:30:00");
});
