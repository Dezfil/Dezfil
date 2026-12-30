import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ResultTable } from "./ResultTable";

/** A result as a table: numbers on the right by the kind of their column, and
 * the headings also where there are no rows. */

const COLUMNS = [
  { name: "street", type: "VARCHAR" },
  { name: "year", type: "INTEGER" },
  { name: "rate", type: "DOUBLE" },
];
const draw = (rows: Record<string, unknown>[], more = {}) => renderToStaticMarkup(<ResultTable columns={COLUMNS} rows={rows} geometryColumn={null} footer={null} {...more} />);
const cells = (html: string, tag: "th" | "td") => [...html.matchAll(new RegExp(`<${tag}([^>]*)>(.*?)</${tag}>`, "g"))].map(([, attributes, text]) => ({ right: attributes.includes("data-number"), title: /title="([^"]*)"/.exec(attributes)?.[1], text: text.replace(/<[^>]*>/g, " ").trim() }));

describe("numbers in a result", () => {
  it("stand on the right with their heading, empty ones too, and text that looks like one does not", () => {
    const html = draw([{ street: "1204", year: 2025, rate: 1.5 }, { street: null, year: null, rate: 0.123456789 }]);
    expect(cells(html, "th").slice(1).map((c) => c.right)).toEqual([false, true, true]);
    expect(cells(html, "td").filter((_, i) => i % 4).map((c) => [c.text, c.right])).toEqual([
      ["1204", false], ["2025", true], ["1.500000", true],
      ["NULL", false], ["NULL", true], ["0.123457", true],
    ]);
  });

  it("say that a click shows more only where digits were left out", () => {
    const html = draw([{ street: "a", year: 12345678, rate: 0.123456789 }]);
    expect(cells(html, "td").map((c) => c.title)).toEqual([undefined, undefined, undefined, "Click to read the whole value"]);
  });

  it("say so too where a whole number is longer than a column is wide", () => {
    const longest = "-170141183460469231731687303715884105728";
    const [, , short] = cells(draw([{ street: "a", year: longest, rate: 1 }]), "td");
    expect(short).toEqual({ right: true, title: undefined, text: longest });
    const [, , long] = cells(draw([{ street: "a", year: "9".repeat(150), rate: 1 }]), "td");
    expect(long).toEqual({ right: true, title: "Click to read the whole value", text: `${"9".repeat(120)}…` });
  });
});

it("keeps its headings without rows, with a sentence under them", () => {
  const html = draw([]);
  expect(cells(html, "th").map((c) => c.text)).toEqual(["", "street VARCHAR", "year INTEGER", "rate DOUBLE"].map((t) => expect.stringMatching(t.replace(" ", "\\s+"))));
  expect(html).toContain("The query ran and returned zero rows.</p>");
  expect(draw([], { emptyText: "This table has no rows." })).toContain("This table has no rows.</p>");
});

it("reads a cell by its column's type: a time difference in words, a row that only looks like one as it is", () => {
  const three = { months: 0, days: 1, micros: "7200000000" };
  const html = draw([{ waited: three, looks: three }], { columns: [{ name: "waited", type: "INTERVAL" }, { name: "looks", type: "STRUCT(months INTEGER, days INTEGER, micros VARCHAR)" }] });
  expect(cells(html, "td").slice(1).map((c) => c.text.replaceAll("&quot;", '"'))).toEqual(["1 day 2 hours", JSON.stringify(three)]);
});
