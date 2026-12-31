import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { LayerField } from "@/lib/layer-fields";
import type { LayerFilter } from "@/lib/viz";
import { closePrivateState } from "../auth/private-state";
import { DocumentEditorContext, type DocumentEditorPort } from "../document-editor-context";
import { aLayer } from "../testing/a-map";
import { mountForm } from "../testing/field-host";
import { FilterSection } from "./FilterSection";
import { useLayerRenders } from "./use-layer-renders";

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

  it("says how many it leaves out where the field has more values than are listed", async () => {
    answer = async () => Response.json({ field: "type", kind: "text", numeric: false, values: TYPES, truncated: true });
    await open(["type 1", "type 2"], { exclude: true });
    expect(kept()).toEqual(["Leaves out 2 values"]);
  });

  it("says nothing before the values are read", async () => {
    answer = () => new Promise(() => {});
    await open(["type 1"]);
    expect(page.all("label")).toHaveLength(1);
    expect(kept()).toEqual([]);
  });
});

it("a filter on whole numbers shows no decimals while its layer is saved and read again", async () => {
  const riders = { name: "riders", type: "INTEGER", numeric: true, kind: "numeric" } as LayerField;
  answer = async () => Response.json({ field: "riders", kind: "numeric", numeric: true, min: 1, max: 20, mean: 9, bins: [] });
  // The choices are taken back with the save, and come anew after it.
  const section = (min: number, fields: LayerField[], id = "a") =>
    page.render(<FilterSection layer={aLayer({ id, filters: [{ field: "riders", kind: "range", min, max: 18 }] })} fields={fields} onFilters={async () => true} />);
  const shown = () => [page.all("input").filter((box) => box.getAttribute("type") !== "range").map((box) => box.value), page.all("[data-kind]").length];
  await section(11, [riders]);
  await page.settle();
  expect(shown()).toEqual([["11", "18"], 1]);
  await section(12, []);
  await page.settle();
  expect(shown()).toEqual([["12", "18"], 1]);
  await section(12, [{ ...riders }]);
  await page.settle();
  expect(shown()).toEqual([["12", "18"], 1]);
  // Nothing is known of another layer's column by that name.
  await section(12, [], "b");
  await page.settle();
  expect(shown()[1]).toBe(0);
});

/** A filter that keeps `a`, over data that changes under it. */
describe("a filter whose data changed", () => {
  const values = (...of: string[]) => Response.json({ field: "type", kind: "text", numeric: false, values: of, truncated: false });
  const asked = () => vi.mocked(fetch).mock.calls.map(([url]) => String(url)).filter((url) => url.includes("/fields/")).length;
  const listed = () => page.all("label").map((label) => label.textContent);
  const query = (sql: string) => aLayer({ sql, filters: [{ field: "type", kind: "values", values: ["a"] }] });
  const section = (sql: string) => <FilterSection layer={query(sql)} fields={[field]} onFilters={async () => true} />;
  /** The next answer waits until it is let go. */
  const hold = (...of: string[]) => {
    let go = () => {};
    const held = new Promise<void>((resolve) => { go = resolve; });
    answer = async () => { await held; return values(...of); };
    return async () => { go(); await page.settle(); };
  };

  it("counts nothing by the values of the old query, and asks for the new ones", async () => {
    answer = async () => values("a", "b");
    await page.render(section("SELECT * FROM old"));
    await page.settle();
    expect([kept(), listed()]).toEqual([["Keeps 1 of 2 values"], ["a", "b"]]);
    const arrive = hold("b", "c");
    await page.render(section("SELECT * FROM new"));
    await page.settle();
    expect(kept()).toEqual([]);
    await arrive();
    expect([kept(), listed()]).toEqual([["Keeps 0 of 2 values"], ["b", "c", "a"]]);
  });

  it("waits with asking until the server holds the new query", async () => {
    answer = async () => values("a", "b");
    let stored: ReturnType<typeof query> | null = query("SELECT * FROM old");
    const shown = (sql: string) => (
      <DocumentEditorContext.Provider value={{ settledLayer: () => stored } as unknown as DocumentEditorPort}>{section(sql)}</DocumentEditorContext.Provider>);
    await page.render(shown("SELECT * FROM old"));
    await page.settle();
    expect(asked()).toBe(1);
    stored = null;
    await page.render(shown("SELECT * FROM new"));
    await page.settle();
    expect([asked(), kept()]).toEqual([1, []]);
    answer = async () => values("b", "c");
    stored = query("SELECT * FROM new");
    await page.render(shown("SELECT * FROM new"));
    await page.settle();
    expect([asked(), kept()]).toEqual([2, ["Keeps 0 of 2 values"]]);
  });

  it("asks anew too when a shape is drawn into it and the query stays", async () => {
    answer = async () => values("a", "b");
    function Drawn() {
      const { rereadRows } = useLayerRenders();
      return <>{section("SELECT * FROM drawn")}<button onClick={() => void rereadRows(aLayer().id)}>draw</button></>;
    }
    await page.render(<Drawn />);
    await page.settle();
    const arrive = hold("a", "b", "c");
    await page.press(page.button("draw"));
    await page.settle();
    expect(kept()).toEqual([]);
    await arrive();
    expect([kept(), listed()]).toEqual([["Keeps 1 of 3 values"], ["a", "b", "c"]]);
  });

  it("is not asked for its values again for a tick", async () => {
    await open(TYPES);
    tick("type 3").onChange!({});
    await page.settle();
    await page.press(page.button("None"));
    expect([asked(), kept()]).toEqual([1, ["Keeps 0 of 12 values"]]);
  });
});
