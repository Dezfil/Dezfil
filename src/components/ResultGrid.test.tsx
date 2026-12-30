import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { ResultGrid } from "./ResultGrid";
import type { QueryResult } from "./query-types";

const result = (preview: Record<string, unknown>[]): QueryResult => ({
  columns: [{ name: "__proto__", type: "VARCHAR" }, { name: "constructor", type: "VARCHAR" }],
  rowCount: preview.length, preview, previewTruncated: false, runtimeMs: 3,
});

it("a column named __proto__ or constructor shows the row's own value, and a row without one shows the empty glyph, never what the prototype carries", () => {
  // Rows arrive as parsed JSON, which keeps either name as an own key.
  const own = renderToStaticMarkup(<ResultGrid result={result([JSON.parse('{"__proto__":"north","constructor":"Ada"}')])} />);
  expect(own).toContain('title="north"');
  expect(own).toContain(">north<");
  expect(own).toContain(">Ada<");
  const missing = renderToStaticMarkup(<ResultGrid result={result([{}])} />);
  expect(missing.match(/∅/g)).toHaveLength(2);
  expect(missing).not.toContain("[object Object]");
  expect(missing).not.toContain("function Object");
});

it("reads a time difference in words, in the cell and in its title", () => {
  const waited = { ...result([{ waited: { months: 0, days: 1, micros: "7200000000" } }]), columns: [{ name: "waited", type: "INTERVAL" }] };
  const html = renderToStaticMarkup(<ResultGrid result={waited} />);
  expect(html).toContain('title="1 day 2 hours"');
  expect(html).toContain(">1 day 2 hours<");
});

it("goes by the column's type, and shows a list, a row and a map as what they hold", () => {
  const waited = { months: 0, days: 1, micros: "7200000000" }, looks = { months: 1, days: 2, micros: "3" };
  const columns = [{ name: "list", type: "INTERVAL[]" }, { name: "looks", type: "STRUCT(months INTEGER, days INTEGER, micros VARCHAR)" }, { name: "map", type: "MAP(VARCHAR, INTEGER)" }, { name: "names", type: "VARCHAR[]" }];
  const row = { list: [waited], looks, map: [{ key: "a", value: 1 }], names: ["a", "b"] };
  const html = renderToStaticMarkup(<ResultGrid result={{ ...result([row]), columns }} />);
  expect(html).not.toContain("[object Object]");
  for (const text of ['["1 day 2 hours"]', '{"months":1,"days":2,"micros":"3"}', '[{"key":"a","value":1}]', '["a","b"]']) {
    const written = text.replaceAll('"', "&quot;");
    expect(html).toContain(`title="${written}"`);
    expect(html).toContain(`>${written}<`);
  }
});
