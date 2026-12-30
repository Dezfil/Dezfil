import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { TableInspection } from "../api";
import { ResultTable } from "../sql/ResultTable";
import { RACKS, graphOf } from "./canvas-fixtures";
import { DataTab } from "./DataTab";
import type { SourceMember } from "./graph";
import { SourcePanel } from "./SourcePanel";

/** Where a workflow shows a dataset its columns say their kind in plain
 * words; beside a query they keep the ones the query is written in. */

const columns = [{ name: "riders", type: "BIGINT" }, { name: "geom", type: "GEOMETRY('EPSG:4326')" }];
const rows = [{ riders: "12", geom: "POINT (1 2)" }];
vi.mock("./use-table-facts", () => ({
  useTableFacts: () => ({ state: "read", facts: { rowCount: 1, format: "geoparquet", sourceFilename: "a.csv", inputs: null, columns } }),
}));

const PLAIN = /data-hint="BIGINT"[^>]*>Whole number<span[^>]*>, BIGINT<\/span>/;

describe("the kinds of a dataset's columns in a workflow", () => {
  it("are plain words over the Data tab's rows", () => {
    const inspection = { columns, preview: rows, rowCount: 1, geometryColumn: "geom" } as unknown as TableInspection;
    const html = renderToStaticMarkup(<DataTab inspection={{ status: "read", value: inspection }} retry={() => {}} />);
    expect(html).toMatch(PLAIN);
    expect(html).toContain(">Geometry (WGS 84)<");
  });

  it("are plain words in the source's panel", () => {
    const graph = graphOf(RACKS);
    const member = graph.members.find((m) => m.kind === "source") as SourceMember;
    const html = renderToStaticMarkup(
      <SourcePanel member={{ ...member, missing: false }} graph={graph} onSelect={() => {}} onClose={() => {}} onRemove={() => {}} />,
    );
    expect(html).toMatch(PLAIN);
    expect(html).not.toContain("bigint");
  });

  it("stay the database's words over the rows of a query", () => {
    const html = renderToStaticMarkup(<ResultTable columns={columns} rows={rows} geometryColumn="geom" footer={null} />);
    expect(html).toContain(">BIGINT</span>");
    expect(html).not.toContain("Whole number");
  });
});
