import { describe, expect, it } from "vitest";
import type { MapOverview, TableListing } from "../api";
import type { WorkflowListing } from "../workflow-model";
import {
  datasetSub,
  exportLine,
  exportRows,
  footerStatus,
  groupSmall,
  mapRowMeta,
  omittedLine,
  sizeText,
  sizeTotal,
  treeRows,
  workflowRowMeta,
  type ExportDatasetRow,
} from "./export-model";

/** The 16-C dialog's model — the exact forms
 * asserted as authored literals, never re-derived. */

const ds = (over: Partial<ExportDatasetRow>): ExportDatasetRow => ({
  id: "t1",
  name: "stations",
  qualifiedName: over.name ?? "stations",
  owner: null,
  sizeBytes: 1024,
  source: "upload",
  madeBy: null,
  projectIds: ["p1"],
  geometryColumn: "geometry",
  geometryType: "POINT",
  ...over,
});

describe("row facts and sub-line precedence", () => {
  it("meta lines", () => {
    expect(mapRowMeta({ id: "m", name: "M", layerCount: 1, published: false })).toBe("1 layer");
    expect(mapRowMeta({ id: "m", name: "M", layerCount: 3, published: true })).toBe("3 layers · published");
    expect(workflowRowMeta({ id: "w", name: "W", nodeCount: 4 })).toBe("4 nodes");
  });

  const names = new Map([
    ["p1", "Berlin"],
    ["p2", "Atlas"],
    ["p3", "Harbor"],
  ]);
  const sub = (over: Partial<ExportDatasetRow>) => {
    const { owner, text } = datasetSub(ds(over), "p1", names);
    return `${owner ? `[${owner}]` : ""}${text}`;
  };

  it("shared wins over result; several memberships list alphabetically", () => {
    expect(sub({ source: "operation", madeBy: "workflow", projectIds: ["p1", "p3", "p2"] })).toBe(
      "also in Atlas, Harbor, included as a copy",
    );
    expect(sub({})).toBe("");
  });

  it("says what calculated a dataset, and no more than the page knows", () => {
    expect(sub({ source: "operation", madeBy: "workflow" })).toBe("Made by a workflow");
    expect(sub({ source: "operation", madeBy: "tool" })).toBe("Made with a tool");
    expect(sub({ source: "operation" })).toBe("A calculated result");
  });

  it("says whose dataset it is in front of the rest, or alone", () => {
    const owner = "Jonas Weber";
    expect(sub({ owner, source: "operation", madeBy: "workflow" })).toBe("[Jonas Weber]’s · Made by a workflow");
    expect(sub({ owner, projectIds: ["p1", "p2"] })).toBe("[Jonas Weber]’s · also in Atlas, included as a copy");
    expect(sub({ owner })).toBe("[Jonas Weber]’s dataset");
  });
});

describe("the project's members, from the listings", () => {
  const lena = { name: "Lena Vogel", sqlName: "lena" };
  const jonas = { name: "Jonas Weber", sqlName: "jonas" };
  const table = (id: string, name: string, owner: typeof lena, source = "upload") =>
    ({
      id, name, qualifiedName: owner === lena ? name : `${owner.sqlName}.${name}`, owner, source,
      sizeBytes: 10, projectIds: ["p1"], geometryColumn: null, geometryType: null,
    }) as unknown as TableListing;
  const recipe = (id: string, origin: "workflow" | "builder", projectId: string | null, steps: unknown[]) =>
    ({ id, name: id, origin, projectId, steps }) as unknown as WorkflowListing;
  const rows = exportRows({
    projectId: "p1",
    maps: [{ id: "m1", name: "Survey", layerCount: 2, publishedAt: "2026-10-01" }] as unknown as MapOverview[],
    tables: [
      table("t1", "rates", lena, "operation"), table("t2", "rates", jonas, "operation"), table("t3", "buffers", lena, "operation"),
      table("t4", "saved", lena, "operation"), table("t5", "gaps", jonas), table("t6", "hulls", lena, "operation"),
    ],
    recipes: [
      recipe("rates", "workflow", "p1", [{ output: { id: "t1" }, otherOutputs: [{ id: "t2" }] }, { output: null }]),
      recipe("buffers", "builder", null, [{ output: { id: "t3" } }]),
      recipe("elsewhere", "workflow", "p2", [{ output: { id: "t6" } }]),
    ],
    me: "lena",
  });

  it("are the project's maps and workflows, and no tool or workflow that is filed elsewhere", () => {
    expect(rows.maps).toEqual([{ id: "m1", name: "Survey", layerCount: 2, published: true }]);
    expect(rows.workflows).toEqual([{ id: "rates", name: "rates", nodeCount: 2 }]);
  });

  it("say what made each dataset, every runner's result included, wherever the workflow is", () => {
    expect(rows.datasets.map((d) => [d.id, d.madeBy])).toEqual([
      ["t1", "workflow"], ["t2", "workflow"], ["t3", "tool"], ["t4", null], ["t5", null], ["t6", "workflow"],
    ]);
  });

  it("name the owner of somebody else's alone", () => {
    expect(rows.datasets.map((d) => d.owner)).toEqual([null, "Jonas Weber", null, null, "Jonas Weber", null]);
  });
});

describe("the first line", () => {
  it("says what the picked format gives, CSV beside GeoJSON included", () => {
    const line = (as: string) =>
      `One .zip file. The datasets, as ${as}, can be uploaded to any Dezfil. Maps and workflows are JSON, to keep.`;
    expect(exportLine("geoparquet")).toBe(line("GeoParquet"));
    expect(exportLine("geojson")).toBe(line("GeoJSON or CSV"));
    expect(exportLine("csv")).toBe(line("CSV"));
  });
});

describe("the exact forms", () => {
  it("sizes under the rule", () => {
    expect(sizeText(sizeTotal([ds({}), ds({ sizeBytes: 1024 })]))).toBe("2 KB");
    expect(sizeText(sizeTotal([ds({}), ds({ sizeBytes: null })]))).toBe("≥ 1 KB");
  });

  it("group smalls and footer", () => {
    expect(groupSmall(3, 3)).toBe("3");
    expect(groupSmall(1, 3)).toBe("1 of 3");
    expect(groupSmall(2, 5, "9 KB")).toBe("2 of 5 · 9 KB");
    expect(
      footerStatus({ maps: 2, workflows: 0, datasets: 1 }, "9 KB"),
    ).toBe("2 maps · 0 workflows · 1 dataset · 9 KB");
    expect(footerStatus({ maps: 0, workflows: 0, datasets: 0 }, "0 B")).toBe(
      "Nothing chosen",
    );
  });

  it("the omitted line names only non-zero groups", () => {
    expect(omittedLine({ maps: 1, workflows: 0, datasets: 2 })).toBe(
      "1 map · 2 datasets",
    );
    expect(omittedLine({ maps: 0, workflows: 0, datasets: 0 })).toBe("");
  });
});

describe("the review tree (complete)", () => {
  it("names every map file and every dataset file — no summary row", () => {
    const rows = treeRows({
      file: "  Berlin Study!  ",
      maps: [
        { id: "a", name: "Transit map", layerCount: 1, published: false },
        { id: "b", name: "Transit map", layerCount: 2, published: false },
      ],
      workflows: [],
      datasets: [
        ds({ name: "d1" }),
        ds({ name: "d2" }),
        ds({ name: "d3" }),
        ds({ name: "d4" }),
      ],
      datasetSize: "4 KB",
    });
    expect(rows.map((r) => r.label)).toEqual([
      "berlin-study.dezfil/",
      "project.json",
      "maps/",
      "transit-map.json",
      "transit-map-2.json",
      "datasets/",
      "d1.parquet",
      "d2.parquet",
      "d3.parquet",
      "d4.parquet",
    ]);
    expect(rows.some((r) => r.label === "…")).toBe(false);
    expect(rows.find((r) => r.label === "datasets/")?.note).toBe(
      "4 datasets · 4 KB",
    );
    // No workflows folder when none are chosen.
    expect(rows.some((r) => r.label === "workflows/")).toBe(false);
  });

  it("names two people's datasets of one name as the archive does", () => {
    const rows = treeRows({
      file: "study",
      maps: [],
      workflows: [],
      datasets: [ds({ name: "rates" }), ds({ name: "rates", qualifiedName: "jonas_weber.rates", owner: "Jonas Weber" })],
      datasetSize: "2 KB",
    });
    expect(rows.filter((r) => r.depth === 2).map((r) => r.label)).toEqual(["rates.parquet", "jonas_weber.rates.parquet"]);
  });

  it("names datasets by their effective format, and claims no size for a conversion", () => {
    const rows = treeRows({
      file: "study",
      maps: [],
      workflows: [],
      datasets: [
        ds({ name: "stations" }),
        ds({ name: "readings", geometryColumn: null, geometryType: null }),
      ],
      datasetSize: null,
      datasetFormat: "geojson",
    });
    expect(rows.map((r) => r.label)).toEqual([
      "study.dezfil/",
      "project.json",
      "datasets/",
      "stations.geojson",
      "readings.csv",
    ]);
    expect(rows.find((r) => r.label === "datasets/")?.note).toBe("2 datasets");
    const csv = treeRows({
      file: "study",
      maps: [],
      workflows: [],
      datasets: [ds({ name: "stations" })],
      datasetSize: null,
      datasetFormat: "csv",
    });
    expect(csv.map((r) => r.label)).toContain("stations.csv");
    expect(
      footerStatus({ maps: 1, workflows: 0, datasets: 2 }, null),
    ).toBe("1 map · 0 workflows · 2 datasets");
  });
});
