import type { ComponentProps } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ReactFlowProvider } from "@xyflow/react";
import { describe, expect, it } from "vitest";
import { OPERATIONS } from "@/lib/operations/catalog";
import type { TableListing } from "../api";
import type { WorkflowStep } from "../workflow-model";
import { CanvasPane } from "./CanvasPane";
import { stepOf, sql } from "./canvas-fixtures";
import { canvasGraph, type LayoutInput } from "./graph";
import { listedSources, sourceGroups } from "./source-groups";
import { WorkflowFactsProvider } from "./workflow-facts";

/**
 * The pane's Sources for Ada, on her own workflow with one step that she and
 * Bo have both run.
 */

const listed = (id: string, owner: string | null, name: string, source = "upload"): TableListing =>
  ({
    id, name, qualifiedName: owner && owner !== "ada" ? `${owner}.${name}` : name, source,
    owner: owner ? { name: owner, sqlName: owner } : null, rowCount: 3, geometryColumn: null,
  }) as unknown as TableListing;

const roads = listed("t1", "ada", "roads");
const sketch = listed("t2", "ada", "my_sketch", "sketch");
const buffers = listed("t3", "ada", "buffers", "operation");
const bosParks = listed("t4", "bo", "parks");
const bosAreas = listed("t5", "bo", "areas", "operation");
const amysZones = listed("t6", "amy", "zones");
const result = listed("t7", "ada", "rates", "operation");
const bosResult = listed("t8", "bo", "rates", "operation");
const ALL = [roads, bosParks, buffers, bosAreas, result, sketch, bosResult, amysZones];

const refOf = (t: TableListing) => ({ id: t.id, name: t.name, rowCount: t.rowCount }) as unknown as NonNullable<WorkflowStep["output"]>;
const graphWith = (layout: LayoutInput = { steps: {}, sources: {} }) =>
  canvasGraph({
    steps: [stepOf(sql("rates", "roads"), 0, { output: refOf(result), otherOutputs: [refOf(bosResult)] as unknown as WorkflowStep["otherOutputs"] })],
    layout, tables: ALL, operations: OPERATIONS, home: "ada",
  });
const typed = (t: TableListing) => t.qualifiedName ?? t.name;
const names = (tables: readonly TableListing[]) => tables.map(typed);

describe("the listing the pane draws from", () => {
  it("leaves out what this workflow's steps made, the reader's result and the other people's", () => {
    expect(names(listedSources(ALL, graphWith()))).toEqual(["roads", "bo.parks", "buffers", "bo.areas", "my_sketch", "amy.zones"]);
  });

  it("keeps another person's result that somebody put on the canvas", () => {
    const placed = graphWith({ steps: {}, sources: { "bo.rates": { x: 0, y: 0 } } });
    expect(names(listedSources(ALL, placed))).toContain("bo.rates");
    expect(names(listedSources(ALL, placed))).not.toContain("rates");
  });
});

describe("the groups", () => {
  const groups = (tables: TableListing[], reader: string | null = "ada") =>
    sourceGroups(tables, reader, typed).map((g) => [g.label, names(g.tables)]);

  it("are the reader's tables, the reader's tool outputs and what is shared, the shared ones by the name shown", () => {
    expect(groups(listedSources(ALL, graphWith()))).toEqual([
      ["Your tables", ["roads", "my_sketch"]],
      ["Your tool outputs", ["buffers"]],
      ["Shared with you", ["amy.zones", "bo.areas", "bo.parks"]],
    ]);
  });

  it("leaves out a group with nothing in it", () => {
    expect(groups([roads])).toEqual([["Your tables", ["roads"]]]);
    expect(groups([bosParks])).toEqual([["Shared with you", ["bo.parks"]]]);
    expect(groups([])).toEqual([]);
  });

  it("goes by the listed owner, however the name reads and is written", () => {
    // Bo's workflow writes his own tables plainly and Ada's with her name.
    const onBos = { ...roads, qualifiedName: "ada.roads" };
    expect(groups([onBos], "ADA")).toEqual([["Your tables", ["ada.roads"]]]);
    expect(groups([{ ...bosParks, qualifiedName: "parks" }])).toEqual([["Shared with you", ["parks"]]]);
  });

  it("goes by the name where nobody is signed in or no owner is listed", () => {
    expect(groups([roads, bosParks, listed("t9", null, "shapes")], null)).toEqual([
      ["Your tables", ["roads", "shapes"]],
      ["Shared with you", ["bo.parks"]],
    ]);
  });
});

describe("the pane", () => {
  const facts = { reader: "ada" } as ComponentProps<typeof WorkflowFactsProvider>["value"];
  const html = renderToStaticMarkup(
    <WorkflowFactsProvider value={facts}>
      <ReactFlowProvider>
        <CanvasPane graph={graphWith()} tables={ALL} operations={OPERATIONS} onAddTool={() => {}} onAddSource={() => {}} onAddData={() => {}} isOverCanvas={() => true} />
      </ReactFlowProvider>
    </WorkflowFactsProvider>,
  );

  it("draws the three groups in this order, and counts what it lists", () => {
    expect([...html.matchAll(/data-source-group="([^"]*)"/g)].map((m) => m[1])).toEqual(["tables", "outputs", "shared"]);
    expect([...html.matchAll(/data-table="([^"]*)"/g)]).toHaveLength(6);
    expect(html).toMatch(/Sources\s*<span[^>]*>6</);
  });
});
