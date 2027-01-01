import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { TemplateDetail } from "@/lib/templates/card";
import type { TemplateContents } from "@/lib/templates/opened";
import type { TableInspection } from "./api";
import { estimateLabel } from "./connections/postgis-catalogue-model";
import type { PostgisRemoteRelation } from "./connections/postgis-pane-types";
import { PostgisCompletionFacts, type PostgisDataCompletion } from "./connections/PostgisDataDone";
import { importPreviewReadout } from "./feature-readout";
import { ResultGrid } from "./ResultGrid";
import { ResultMap } from "./sql/ResultMap";
import { TableDetailScreen } from "./TableDetailScreen";
import { HowItsMade } from "./templates/HowItsMade";
import { useAsync } from "./ui/AsyncState";
import { BandFacts } from "./workflow-canvas/BandFacts";

/** One of a thing is counted as one, wherever a number of rows, columns or
 * features is shown: 1 row, 1 column, 1 feature. */
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }), usePathname: () => "/tables/depots" }));
vi.mock("./ui/AsyncState", async (original) => ({ ...await original<typeof import("./ui/AsyncState")>(), useAsync: vi.fn() }));
vi.mock("./builder/drawer/use-recipes", () => ({ useRecipes: () => ({ recipes: [], error: null, reload: vi.fn() }) }));
vi.mock("./TablePreviewMap", () => ({ TablePreviewMap: () => null }));
vi.mock("./shell/PlainCrumbTail", () => ({ PlainCrumbTail: () => null }));
vi.mock("./map/FeaturePreviewMap", () => ({ FeaturePreviewMap: ({ children }: { children: ReactNode }) => <div>{children}</div> }));

const said = (node: ReactNode) => renderToStaticMarkup(node).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
const rows = (n: number) => Array.from({ length: n }, (_, i) => ({ id: i + 1, geom: { type: "Point", coordinates: [i, 0] } }));
const columns = (n: number) => ["id", "name"].slice(0, n).map((name) => ({ name, type: "VARCHAR" }));
const table = (n: number, width: number): TableInspection => ({
  id: "t1", name: "depots", qualifiedName: "depots", owner: { name: "Ada", sqlName: "ada" }, sourceFilename: "depots.csv", file: "tables/t1.parquet",
  format: "csv", geometryColumn: null, geometryType: null, crsAssumed: false, headerSuspect: false, rowCount: n, source: "upload", sourceParams: null,
  createdAt: "2026-12-30T10:00:00Z", importedAt: "2026-12-30T10:00:00Z", columns: columns(width), preview: rows(n), sizeBytes: 1024, projectIds: [], inputs: null,
});
const read = (value: unknown) => vi.mocked(useAsync).mockReturnValue({ state: { status: "ready", value }, retry: vi.fn() } as never);

beforeEach(() => read(null));
afterEach(() => vi.clearAllMocks());

describe.each([
  { n: 1, row: "1 row", column: "1 column", feature: "1 feature" },
  { n: 2, row: "2 rows", column: "2 columns", feature: "2 features" },
])("$n of a thing", ({ n, row, column, feature }) => {
  const whole = (count: string) => new RegExp(`(^|[^\\d,])${count}(?!\\w)`);

  it("on a table's page, over its rows", () => {
    read(table(n, n));
    const page = said(<TableDetailScreen name="depots" />);
    expect(page).toMatch(new RegExp(`Showing the first ${n} of ${row}(?!\\w)`));
    expect(page).toMatch(new RegExp(`· ${column}(?!\\w)`));
  });

  it("over the result of a query", () => {
    const html = said(<ResultGrid result={{ columns: columns(n), rowCount: n, preview: rows(n), previewTruncated: false, runtimeMs: 3 }} />);
    expect(html).toMatch(whole(row));
    expect(html).toMatch(whole(column));
  });

  it("in the head of a workflow's results", () => {
    expect(said(<BandFacts rowCount={n} columns={n} />).trim()).toBe(`${row} ${column}`);
  });

  it("on the map of a query's result", () => {
    const html = said(<ResultMap columns={columns(1)} rows={rows(n)} geometryColumn="geom" rowCount={n} />);
    expect(html).toMatch(whole(feature));
  });

  it("for a table imported from PostGIS, and one that is there to import", () => {
    const done = { connection: { name: "City" }, relation: { schema: "public", name: "depots" }, table: table(n, 1), filter: "" } as unknown as PostgisDataCompletion;
    expect(said(<PostgisCompletionFacts completion={done} />)).toMatch(whole(row));
    expect(estimateLabel({ kind: "table", approxRows: n } as PostgisRemoteRelation)).toBe(`~${row}`);
  });

  it("for the data of a template", () => {
    const template = { dataDate: "2026-01-01", steps: [], sources: [], howMade: { question: "Where?", datasets: [{ dataset: "depots", made: "Kept as it is" }], styling: [] } } as unknown as TemplateDetail;
    const opened = { datasets: [{ name: "depots", rowCount: n, geometryType: null, geometryColumn: null }] } as unknown as TemplateContents;
    const html = said(<HowItsMade template={template} opened={opened} layers={[]} groupOf={() => null} labelOf={null} beside="map" />);
    expect(html).toMatch(new RegExp(`· ${row}(?!\\w)`));
  });

  it("for what an Overture Maps or OpenStreetMap import would bring", () => {
    expect(importPreviewReadout({ featureCount: n, truncated: false, cap: 5000 })).toBe(`Showing ${feature} on the map`);
  });
});

it("goes by the number it stands behind, and says where a preview stops", () => {
  const html = said(<ResultMap columns={columns(1)} rows={rows(1)} geometryColumn="geom" rowCount={1200} />);
  expect(html).toContain("1 of 1,200 features");
  expect(importPreviewReadout({ featureCount: 5000, truncated: true, cap: 5000 })).toBe("Showing 5,000 features on the map, first 5,000 of more");
});
