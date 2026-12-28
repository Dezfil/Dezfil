import { describe, expect, it } from "vitest";
import type { Positions } from "./arrange";
import {
  BIKES,
  DISTRICTS,
  POPULATION,
  RACKS,
  RACKS_ARRANGED,
  buffer,
  graphOf,
  layoutOf,
  note,
  rwanda,
  sql,
} from "./canvas-fixtures";
import type { CanvasGraph } from "./graph";
import { initialPositions, type LayoutRead } from "./placement";
import { reconcileNodes } from "./reconcile-nodes";
import { positionsOf } from "./screen-positions";
import { flowNodes, isNoteNode, noteFlowNode, type FlowNode } from "./to-flow";

/**
 * A read that changes an open page's tiles: what stays, where new ones
 * stand, and that a fresh page opens the same way.
 */

const TABLES: Positions = { [DISTRICTS]: RACKS_ARRANGED[DISTRICTS], [BIKES]: RACKS_ARRANGED[BIKES], [POPULATION]: RACKS_ARRANGED[POPULATION] };
const page = (graph: CanvasGraph, layout: LayoutRead): FlowNode[] => [
  ...layout.notes.map((n, i) => noteFlowNode(n, false, i)),
  ...flowNodes(graph, initialPositions(graph, layout)),
];
const readers = (...ids: string[]) => ids.map((id) => buffer(id, "stations"));

type Case = { name: string; before: CanvasGraph; after: CanvasGraph; layout: LayoutRead; lands: Positions };
const cases: Case[] = [
  { name: "an empty workflow while an agent builds one", before: graphOf([]), after: graphOf(RACKS), layout: { ...layoutOf({}), updatedAt: null }, lands: RACKS_ARRANGED },
  { name: "only a note saved", before: graphOf([]), after: graphOf(RACKS), layout: layoutOf({}, [note()]), lands: RACKS_ARRANGED },
  {
    name: "every tile replaced in one read",
    before: graphOf([buffer("old", "stations")]),
    after: graphOf(RACKS),
    layout: { ...layoutOf({}), updatedAt: null },
    lands: RACKS_ARRANGED,
  },
  {
    // Tables nothing reads yet stand on the canvas because the layout places them.
    name: "two steps over three placed tables",
    before: graphOf([], { steps: {}, sources: { berlin_districts: { x: 48, y: 40 }, bike_racks: { x: 48, y: 184 }, district_population: { x: 48, y: 328 } } }),
    after: graphOf(RACKS),
    layout: layoutOf(TABLES),
    lands: { joined: { x: 288, y: 40 }, keyed: { x: 528, y: 40 } },
  },
  {
    name: "four readers of one table",
    before: graphOf([], { steps: {}, sources: { stations: { x: 48, y: 40 } } }),
    after: graphOf(readers("a", "b", "c", "d")),
    layout: layoutOf({ "src:stations": { x: 48, y: 40 } }),
    lands: { a: { x: 288, y: 40 }, b: { x: 288, y: 184 }, c: { x: 288, y: 328 }, d: { x: 288, y: 472 } },
  },
  {
    name: "a step that reads nothing",
    before: graphOf([], { steps: {}, sources: { stations: { x: 48, y: 40 } } }),
    after: graphOf([sql("alone")], { steps: {}, sources: { stations: { x: 48, y: 40 } } }),
    layout: layoutOf({ "src:stations": { x: 48, y: 40 } }),
    lands: { alone: { x: 288, y: 40 } },
  },
  {
    name: "one reader gone and another come, in the empty place",
    before: graphOf(readers("a", "b", "c", "d", "e")),
    after: graphOf(readers("a", "b", "d", "e", "f")),
    layout: layoutOf(initialPositions(graphOf(readers("a", "b", "c", "d", "e")), { ...layoutOf({}), updatedAt: null })),
    lands: { f: { x: 288, y: 328 } },
  },
  {
    name: "a table a SQL step was edited to read",
    before: graphOf([...RACKS, sql("more", "keyed")]),
    after: graphOf([...RACKS, sql("more", "keyed", "parks")]),
    layout: layoutOf({ ...RACKS_ARRANGED, more: { x: 768, y: 184 } }),
    lands: { "src:parks": { x: 48, y: 472 } },
  },
  {
    name: "two readers in the shipped example",
    before: graphOf(rwanda().written),
    after: graphOf([...rwanda().written, sql("one", "nearest_facility"), sql("two", "nearest_facility")]),
    layout: rwanda().layout,
    lands: { one: { x: 920, y: 320 }, two: { x: 920, y: 464 } },
  },
  {
    name: "a table and its reader in the shipped example",
    before: graphOf(rwanda().written),
    after: graphOf([...rwanda().written, buffer("near", "schools")]),
    layout: rwanda().layout,
    lands: { "src:schools": { x: 328, y: 624 }, near: { x: 568, y: 624 } },
  },
];

describe("new tiles on an open page", () => {
  it.each(cases)("$name: in their columns, and the same on a fresh page", ({ before, after, layout, lands }) => {
    const shown = page(before, layout);
    const next = reconcileNodes(shown, after, layout, {})!;
    const places = positionsOf(next);
    expect(places).toMatchObject(lands);
    expect(places).toEqual(initialPositions(after, layout));
    // Nothing that was there has moved, tile or note.
    const stood = positionsOf(shown);
    for (const id of Object.keys(places)) if (stood[id] && !lands[id]) expect(places[id], id).toEqual(stood[id]);
    expect(next.filter(isNoteNode)).toEqual(shown.filter(isNoteNode));
  });

  it("stand on their saved places, a table as well as a step", () => {
    const shown = page(graphOf(RACKS), layoutOf(RACKS_ARRANGED));
    const saved = { ...RACKS_ARRANGED, "src:parks": { x: 700, y: 720 }, near: { x: 940, y: 720 } };
    const next = reconcileNodes(shown, graphOf([...RACKS, buffer("near", "parks")]), layoutOf(saved), {})!;
    expect(positionsOf(next)).toEqual(saved);
  });

  it("leave a tile on screen where it is when its saved place has changed", () => {
    const shown = page(graphOf(RACKS), layoutOf(RACKS_ARRANGED));
    const elsewhere = { ...RACKS_ARRANGED, joined: { x: 288, y: 600 }, near: { x: 300, y: 800 } };
    const next = reconcileNodes(shown, graphOf([...RACKS, buffer("near", "bike_racks")]), layoutOf(elsewhere), {})!;
    expect(positionsOf(next)).toEqual({ ...RACKS_ARRANGED, near: { x: 300, y: 800 } });
  });

  it("keep clear of a tile placed by hand that no read has brought yet", () => {
    const layout = layoutOf({ "src:stations": { x: 48, y: 40 }, a: { x: 288, y: 40 } });
    const shown = page(graphOf(readers("a")), layout);
    const next = reconcileNodes(shown, graphOf(readers("a", "b")), layout, { mine: { x: 288, y: 184 } })!;
    expect(positionsOf(next).b).toEqual({ x: 288, y: 328 });
  });

  it("take the place they were given by hand, whatever is saved", () => {
    const next = reconcileNodes([], graphOf(readers("a")), layoutOf({ a: { x: 900, y: 900 } }), { a: { x: 96, y: 96 } })!;
    expect(positionsOf(next).a).toEqual({ x: 96, y: 96 });
  });
});

describe("a tile that stays", () => {
  it("stands where it landed until a reload, also when it reads something else by then", () => {
    // Only the table is saved. Two steps arrive that read it; then the second
    // is changed to read the first, and a third arrives that reads the second.
    // Nothing on screen moves, so the open page goes on from where the second
    // landed; a fresh page knows only what each reads now.
    const layout = layoutOf({ "src:stations": { x: 48, y: 40 } });
    const first = graphOf([buffer("p", "stations"), buffer("q", "stations")]);
    const then = graphOf([buffer("p", "stations"), buffer("q", "p"), buffer("r", "q")]);
    const open = reconcileNodes(page(graphOf([], layout), layout), first, layout, {})!;
    expect(positionsOf(open)).toMatchObject({ p: { x: 288, y: 40 }, q: { x: 288, y: 184 } });
    expect(positionsOf(reconcileNodes(open, then, layout, {})!)).toMatchObject({ p: { x: 288, y: 40 }, q: { x: 288, y: 184 }, r: { x: 528, y: 184 } });
    expect(initialPositions(then, layout)).toMatchObject({ p: { x: 288, y: 40 }, q: { x: 528, y: 40 }, r: { x: 768, y: 40 } });
  });

  it("keeps its place, selection, size and the drag in hand", () => {
    const layout = layoutOf(RACKS_ARRANGED);
    const held = page(graphOf(RACKS), layout).map((n) =>
      n.id === "joined" ? ({ ...n, position: { x: 301, y: 207 }, selected: true, dragging: true, measured: { width: 144, height: 114 } } as FlowNode) : n,
    );
    // The same workflow read again: every member is a new object.
    const next = reconcileNodes(held, graphOf(RACKS), layout, {})!;
    expect(next.find((n) => n.id === "joined")).toMatchObject({ position: { x: 301, y: 207 }, selected: true, dragging: true, measured: { width: 144, height: 114 } });
  });
});
