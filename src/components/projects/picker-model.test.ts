import { describe, it, expect } from "vitest";
import {
  PICKER_LINE,
  bringAlong,
  broughtLine,
  comesWith,
  composeChange,
  emptySelection,
  pickerEmptyLine,
  pickerItems,
  pickerLabel,
  pickerStatus,
  pickerTitle,
  searchItems,
  selectionCount,
  type DepsRead,
} from "./picker-model";
import type { DependencyWire } from "./add-model";
import type { MapOverview, TableListing } from "../api";
import type { WorkflowListing } from "../workflow-model";

/** The project-first picker's model. */

const map = (over: Partial<MapOverview>) =>
  ({ id: "m", name: "M", projectId: null, layerCount: 1, updatedAt: "2026-09-01T00:00:00Z", ...over }) as MapOverview;
const wf = (over: Partial<WorkflowListing>) =>
  ({
    id: "w",
    name: "W",
    origin: "workflow",
    projectId: null,
    summary: { nodes: 1, sources: 1, liveOutputs: 0, status: "up_to_date", count: 0 },
    steps: [],
    ...over,
  }) as unknown as WorkflowListing;
const table = (over: Partial<TableListing>) =>
  ({ id: "t", name: "t", projectIds: [], rowCount: 12, geometryColumn: "geom", geometryType: "POLYGON", ...over }) as unknown as TableListing;
const dep = (
  id: string,
  producer: DependencyWire["producer"] = null,
  owned = true,
): DependencyWire => ({
  id,
  name: id,
  qualifiedName: owned ? id : `ada.${id}`,
  source: "upload",
  rowCount: 1,
  projectIds: [],
  geometryColumn: null,
  geometryType: null,
  owned,
  producer: producer && { owned: true, ...producer },
});
const ready = (deps: DependencyWire[]): DepsRead => ({ status: "ready", deps });
const names = new Map([["pa", "Berlin"]]);

describe("what each tab offers", () => {
  it("lists everything not in this project, in listing order, workflow-origin only", () => {
    const lists = pickerItems({
      maps: [map({ id: "m1", projectId: "here" }), map({ id: "m2", projectId: "pa" }), map({ id: "m3" })],
      workflows: [wf({ id: "w1" }), wf({ id: "b1", origin: "builder" }), wf({ id: "w2", projectId: "here" })],
      tables: [table({ id: "t1", projectIds: ["here", "pa"] }), table({ id: "t2", projectIds: ["pa"] })],
      projectId: "here",
      names,
    });
    expect(lists.maps.map((i) => i.id)).toEqual(["m2", "m3"]);
    expect(lists.maps[0].where).toEqual(["Berlin"]);
    expect(lists.workflows.map((i) => i.id)).toEqual(["w1"]);
    expect(lists.datasets.map((i) => i.id)).toEqual(["t2"]);
    expect(lists.datasets[0].fact).toBe("12 rows · Polygons");
  });

  it("searches by name, case-insensitively", () => {
    const items = [{ name: "Stations map" }, { name: "Lane density" }];
    expect(searchItems(items, "LANE")).toEqual([{ name: "Lane density" }]);
    expect(searchItems(items, "  ")).toEqual(items);
  });
});

describe("what comes along with a pick", () => {
  const maker = { id: "w9", name: "Nightly", editRevision: "r" } as unknown as DependencyWire["producer"];
  const reads = new Map([["m1", ready([dep("t1", maker), dep("t2"), dep("theirs", null, false)])], ["w1", ready([dep("t2"), dep("held")])], ["m2", { status: "pending" } as DepsRead]]);
  const along = (over: Partial<ReturnType<typeof emptySelection>>) => {
    const sel = { ...emptySelection(), ...over };
    return Object.fromEntries(comesWith(sel, reads, composeChange(sel, reads, { workflows: new Set(), tables: new Set(["held"]) }).members));
  };

  it("is each dataset and workflow that is sent with it, under everything that brings it", () => {
    expect(along({ maps: new Set(["m1"]) })).toEqual({ t1: ["m1"], t2: ["m1"], w9: ["m1"] });
    expect(along({ maps: new Set(["m1"]), workflows: new Set(["w1"]) })).toEqual({ t1: ["m1"], t2: ["m1", "w1"], w9: ["m1"] });
  });

  it("is nothing that was picked itself, and nothing that is not known yet", () => {
    expect(along({ maps: new Set(["m1", "m2"]), datasets: new Set(["t1"]), workflows: new Set(["w9"]) })).toEqual({ t2: ["m1"] });
    expect(along({})).toEqual({});
  });
});

describe("one composed change", () => {
  it("brings a map's datasets and their distinct producers, a workflow's datasets, a dataset alone; shared ones once", () => {
    const sel = emptySelection();
    sel.maps.add("m1");
    sel.workflows.add("w1");
    sel.datasets.add("t9");
    const reads = new Map<string, DepsRead>([
      ["m1", ready([dep("t1", { id: "wp", name: "Producer" }), dep("t2", { id: "wp", name: "Producer" }), dep("t9")])],
      ["w1", ready([dep("t2"), dep("t3")])],
    ]);
    const c = composeChange(sel, reads);
    expect(c.members.addMaps).toEqual(["m1"]);
    expect(new Set(c.members.addRecipes)).toEqual(new Set(["w1", "wp"]));
    expect(new Set(c.members.addTables)).toEqual(new Set(["t9", "t1", "t2", "t3"]));
    // Unique objects: the picked three plus t1, t2, t3 and the producer.
    expect(c.summary).toEqual({ maps: 1, workflows: 1, datasets: 1, brought: 4 });
    expect(c.blocked).toEqual([]);
    expect(selectionCount(sel)).toBe(3);
  });

  it("neither counts nor sends what the project already holds", () => {
    const sel = emptySelection();
    sel.maps.add("m1");
    const reads = new Map<string, DepsRead>([
      ["m1", ready([dep("t1", { id: "wp", name: "Producer" }), dep("t2", { id: "wq", name: "Other" })])],
    ]);
    const c = composeChange(sel, reads, { workflows: new Set(["wp"]), tables: new Set(["t1"]) });
    expect(c.members.addTables).toEqual(["t2"]);
    expect(c.members.addRecipes).toEqual(["wq"]);
    expect(c.summary.brought).toBe(2);
  });

  it("blocks on a selected object whose bring-along set is not known", () => {
    const sel = emptySelection();
    sel.maps.add("m1");
    sel.workflows.add("w1");
    const reads = new Map<string, DepsRead>([
      ["m1", { status: "failed", error: "nope" }],
    ]);
    const c = composeChange(sel, reads);
    expect(c.blocked).toEqual(["m1", "w1"]);
  });

  it("words the footer", () => {
    expect(pickerStatus({ maps: 0, workflows: 0, datasets: 0, brought: 0 })).toBe("Nothing picked");
    expect(pickerStatus({ maps: 1, workflows: 0, datasets: 2, brought: 3 })).toBe("1 map · 2 datasets · 3 they bring");
    expect(pickerLabel({ maps: 1, workflows: 0, datasets: 2, brought: 3 })).toBe("Add 6 items");
    expect(pickerLabel({ maps: 0, workflows: 0, datasets: 1, brought: 0 })).toBe("Add 1 item");
    expect(pickerLabel({ maps: 0, workflows: 0, datasets: 0, brought: 0 })).toBe("Add");
  });

  it("says that only one's own work is listed, and why a tab is empty", () => {
    expect(pickerTitle("Berlin cycling safety")).toBe("Add items to Berlin cycling safety");
    expect(PICKER_LINE).toBe(
      "Only your own work is listed. A map or workflow is in one project at a time, so adding it moves it here.",
    );
    expect(pickerEmptyLine("maps", true)).toBe("You have no maps outside this project. Other people add their own.");
    expect(pickerEmptyLine("workflows", true)).toBe("You have no workflows outside this project. Other people add their own.");
    expect(pickerEmptyLine("datasets", false)).toBe("You have no datasets outside this project.");
  });
});

/**
 * The picker offers one's own work, and what a picked map or workflow
 * brings is one's own too: another person's dataset or workflow it depends
 * on is named as not theirs to add and never sent.
 */
describe("the picker under sharing", () => {
  const ada = { name: "Ada Okafor", sqlName: "ada" };
  const bo = { name: "Bo Lindqvist", sqlName: "bo" };

  it("offers only one's own maps, workflows and datasets", () => {
    const lists = pickerItems({
      maps: [map({ id: "m1", owner: bo } as Partial<MapOverview>), map({ id: "m2", owner: ada } as Partial<MapOverview>)],
      workflows: [wf({ id: "w1", owner: ada } as Partial<WorkflowListing>), wf({ id: "w2", owner: bo } as Partial<WorkflowListing>)],
      tables: [table({ id: "t1", owner: ada } as Partial<TableListing>), table({ id: "t2", owner: bo } as Partial<TableListing>)],
      projectId: "here",
      names,
      me: "bo",
    });
    expect(lists.maps.map((i) => i.id)).toEqual(["m1"]);
    expect(lists.workflows.map((i) => i.id)).toEqual(["w2"]);
    expect(lists.datasets.map((i) => i.id)).toEqual(["t2"]);
  });

  it("brings only one's own datasets and producing workflows", () => {
    const sel = emptySelection();
    sel.maps.add("m1");
    const reads = new Map<string, DepsRead>([
      ["m1", ready([dep("t1", { id: "wp", name: "Mine" }), dep("t2", { id: "wa", name: "Ada's", owned: false }, false), dep("t3", null, false)])],
    ]);
    const c = composeChange(sel, reads);
    expect(c.members.addTables).toEqual(["t1"]);
    expect(c.members.addRecipes).toEqual(["wp"]);
    expect(c.summary.brought).toBe(2);
  });

  const theirs = (id: string) => ({ ...dep(id, null, false), owner: ada });
  const said = (kind: "map" | "workflow", ...rest: [Parameters<typeof bringAlong>[1], Parameters<typeof bringAlong>[2]?]) => {
    const along = bringAlong(kind, ...rest);
    return { brings: along.brings, notYours: along.notYours.map((item) => `${item.owner?.name} ${item.kind} ${item.name}`) };
  };

  it("names what a picked object brings, and what stays out with its owner", () => {
    expect(said("map", [dep("t1"), theirs("t2"), theirs("t3")])).toEqual({
      brings: ["t1"],
      notYours: ["Ada Okafor dataset t2", "Ada Okafor dataset t3"],
    });
  });

  it("names the workflows that move with a map, with the project each leaves, and none the project holds", () => {
    const makes = (id: string, workflow: string) => dep(id, { id: workflow, name: `Flow ${workflow}` });
    const deps = [makes("t1", "w1"), makes("t2", "w1"), makes("t3", "w2"), makes("t4", "w3"), makes("t5", "w4")];
    const along = bringAlong("map", deps, { workflows: new Set(["w4"]), tables: new Set() });
    expect(along.workflows).toEqual([{ id: "w1", name: "Flow w1" }, { id: "w2", name: "Flow w2" }, { id: "w3", name: "Flow w3" }]);
    expect(bringAlong("workflow", deps).workflows).toEqual([]);
    const leaves = (id: string) => ({ w2: "Survey", w3: "a project you’re not in" })[id] ?? null;
    expect(broughtLine(along, leaves)).toBe("brings t1, t2, t3, t4, t5 and the workflow Flow w1 · moves the workflow Flow w2 out of Survey · moves the workflow Flow w3 out of a project you’re not in");
    expect(broughtLine(along, () => null)).toBe("brings t1, t2, t3, t4, t5 and the workflows Flow w1, Flow w2, Flow w3");
    expect(broughtLine({ brings: [], workflows: [] }, leaves)).toBeNull();
  });

  it("counts the workflow of somebody else that makes one's own dataset, for a map alone: a workflow brings no other", () => {
    const deps = [dep("t1", { id: "wa", name: "Rent pressure", owner: ada, owned: false }), dep("t4", { id: "wa", name: "Rent pressure", owner: ada, owned: false }), theirs("t2")];
    expect(said("map", deps).notYours).toEqual(["Ada Okafor dataset t2", "Ada Okafor workflow Rent pressure"]);
    expect(said("workflow", deps).notYours).toEqual(["Ada Okafor dataset t2"]);
  });

  it("says of nothing that is in the project already that it stays out", () => {
    const deps = [dep("t1", { id: "wa", name: "Rent pressure", owner: ada, owned: false }), theirs("t2"), theirs("t3")];
    expect(said("map", deps, { workflows: new Set(["wa"]), tables: new Set(["t2"]) }).notYours).toEqual(["Ada Okafor dataset t3"]);
  });
});
