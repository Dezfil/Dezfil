import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { LayerField } from "@/lib/layer-fields";
import type { LayerFilter } from "@/lib/viz";
import { closePrivateState } from "../auth/private-state";
import { aLayer } from "../testing/a-map";
import { mountForm } from "../testing/field-host";
import { FilterSection } from "./FilterSection";

/** A filter on values, with what it keeps said over its list. */
const TYPES = Array.from({ length: 12 }, (_, i) => `type ${i + 1}`);
const field = { name: "type", type: "VARCHAR", numeric: false, kind: "text" } as LayerField;
let page: ReturnType<typeof mountForm>;
let answer: () => Promise<Response>;
beforeEach(() => {
  page = mountForm();
  answer = async () => Response.json({ field: "type", kind: "text", numeric: false, values: TYPES, truncated: false });
  vi.stubGlobal("fetch", vi.fn(() => answer()));
});
afterEach(() => { page.unmount(); closePrivateState(); vi.unstubAllGlobals(); });

function Section({ first }: { first: LayerFilter[] }) {
  const [filters, setFilters] = useState(first);
  return <FilterSection layer={aLayer({ filters })} fields={[field]} onFilters={async (next) => { setFilters(next); return true; }} />;
}
const open = async (values: string[], over: object = {}) => {
  await page.render(<Section first={[{ field: "type", kind: "values", values, ...over }]} />);
  await page.settle();
};
const kept = () => page.all('[role="status"]').map((line) => line.textContent);
const tick = (value: string) => page.props(page.all("label").find((label) => label.textContent === value)!.querySelector("input")!);

describe("a filter on values", () => {
  it("says how many it keeps, and follows each tick, All and None at once", async () => {
    await open(TYPES);
    expect(kept()).toEqual(["Keeps 12 of 12 values"]);
    tick("type 3").onChange!({});
    await page.settle();
    expect(kept()).toEqual(["Keeps 11 of 12 values"]);
    await page.press(page.button("None"));
    expect(kept()).toEqual(["Keeps 0 of 12 values"]);
    await page.press(page.button("All"));
    expect(kept()).toEqual(["Keeps 12 of 12 values"]);
  });

  it("counts the whole field, whatever is typed in the search", async () => {
    await open(TYPES.slice(0, 5));
    await page.type(page.one('input[aria-label="Search type values"]'), "type 11");
    expect(page.all("label")).toHaveLength(1);
    expect(kept()).toEqual(["Keeps 5 of 12 values"]);
  });

  it("says what is kept where the filter names what it leaves out", async () => {
    await open(["type 1", "type 2"], { exclude: true });
    expect(kept()).toEqual(["Keeps 10 of 12 values"]);
  });

  it("says nothing before the values are read", async () => {
    answer = () => new Promise(() => {});
    await open(["type 1"]);
    expect(page.all("label")).toHaveLength(1);
    expect(kept()).toEqual([]);
  });
});
