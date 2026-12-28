import { describe, expect, it } from "vitest";
import type { Positions } from "./arrange";
import { BIKES, DISTRICTS, POPULATION, RACKS, RACKS_ARRANGED, buffer, graphOf, rwanda, spatialJoin, sql, joinByKey } from "./canvas-fixtures";
import type { CanvasGraph } from "./graph";
import { landAfter, landTiles } from "./landing";

/** Lands every tile of the graph that has no place in `standing`. */
const land = (graph: CanvasGraph, standing: Positions) =>
  landTiles(graph.members.filter((m) => !standing[m.id]), graph.edges, standing);

describe("a tile without a place", () => {
  it("lands in the column after what it reads, each new step seeing the one before", () => {
    const { [DISTRICTS]: a, [BIKES]: b, [POPULATION]: c } = RACKS_ARRANGED;
    expect(land(graphOf(RACKS), { [DISTRICTS]: a, [BIKES]: b, [POPULATION]: c })).toEqual({
      joined: { x: 288, y: 40 },
      keyed: { x: 528, y: 40 },
    });
  });

  it("takes the next free row when several read one table", () => {
    const graph = graphOf(["a", "b", "c", "d"].map((id) => buffer(id, "stations")));
    expect(land(graph, { "src:stations": { x: 48, y: 40 } })).toEqual({
      a: { x: 288, y: 40 },
      b: { x: 288, y: 184 },
      c: { x: 288, y: 328 },
      d: { x: 288, y: 472 },
    });
  });

  it("takes the place Arrange left between two rows once its step is gone", () => {
    // Five readers arranged stand 144, 144 and 136 apart; the third is gone.
    const graph = graphOf(["a", "b", "d", "e", "f"].map((id) => buffer(id, "stations")));
    const standing = { "src:stations": { x: 48, y: 328 }, a: { x: 288, y: 40 }, b: { x: 288, y: 184 }, d: { x: 288, y: 464 }, e: { x: 288, y: 608 } };
    expect(land(graph, standing)).toEqual({ f: { x: 288, y: 328 } });
  });

  it("goes to the second column, at the canvas's top, when it reads nothing", () => {
    expect(land(graphOf([buffer("a", "stations"), sql("alone")]), { "src:stations": { x: 48, y: 40 }, a: { x: 528, y: 8 } })).toEqual({
      alone: { x: 288, y: 8 },
    });
  });

  it("goes under the first column's tables when it is one", () => {
    const graph = graphOf([spatialJoin("joined", "berlin_districts", "bike_racks"), joinByKey("keyed", "joined", "district_population"), sql("more", "keyed", "parks")]);
    const landed = land(graph, { ...RACKS_ARRANGED, more: { x: 768, y: 184 } });
    expect(landed).toEqual({ "src:parks": { x: 48, y: 472 } });
  });

  it("joins a column that stands 160 to 240 to the right, the nearest one", () => {
    expect(landAfter([{ x: 0, y: 0 }], [{ x: 0, y: 0 }, { x: 240, y: 500 }, { x: 176, y: 900 }])).toEqual({ x: 176, y: 0 });
    expect(landAfter([{ x: 0, y: 0 }], [{ x: 0, y: 0 }, { x: 152, y: 500 }, { x: 248, y: 500 }])).toEqual({ x: 240, y: 0 });
  });

  it("counts from the rightmost input and starts level with the highest", () => {
    expect(landAfter([{ x: 0, y: 300 }, { x: 480, y: 96 }], [])).toEqual({ x: 720, y: 96 });
  });

  it("does not count what a step was only built from", () => {
    const graph = graphOf([buffer("a", "stations")]);
    const edges = [...graph.edges, { ...graph.edges[0], id: "past", from: "far", time: "lineage" as const }];
    expect(landTiles(graph.members.slice(1), edges, { "src:stations": { x: 48, y: 40 }, far: { x: 2000, y: 0 } })).toEqual({ a: { x: 288, y: 40 } });
  });

  it("ends its search where a row more is the same number", () => {
    // Any finite place can be saved over the API, and 1e20 + 144 is 1e20.
    expect(landAfter([{ x: 48, y: 1e20 }], [{ x: 48, y: 1e20 }, { x: 288, y: 1e20 }])).toEqual({ x: 288, y: 1e20 });
    expect(landAfter([{ x: 1e20, y: 40 }], [{ x: 1e20, y: 40 }])).toEqual({ x: 1e20, y: 184 });
    expect(landAfter([{ x: 0, y: -1e20 }], [{ x: 240, y: -1e20 }]).y).toBeLessThan(0);
  });

  it("ends its search on a tile that stands off the grid", () => {
    // 144 under 11 is 155, which the grid takes to 152: 141 away, and free.
    expect(landAfter([{ x: 0, y: 11 }], [{ x: 240, y: 11 }])).toEqual({ x: 240, y: 152 });
  });
});

describe("the shipped template's workflow", () => {
  const at = (): Positions => {
    const { layout } = rwanda();
    return { ...layout.steps, ...Object.fromEntries(Object.entries(layout.sources).map(([name, p]) => [`src:${name}`, p])) };
  };
  const inside = (p: { x: number; y: number }, n: { x: number; y: number; w: number; h: number }) =>
    p.x >= n.x && p.y >= n.y && p.x + 144 <= n.x + n.w && p.y + 114 <= n.y + n.h;

  it("keeps two new readers of a step inside that step's own section", () => {
    const { written, layout } = rwanda();
    const landed = land(graphOf([...written, sql("one", "nearest_facility"), sql("two", "nearest_facility")]), at());
    expect(landed).toEqual({ one: { x: 920, y: 320 }, two: { x: 920, y: 464 } });
    const section = layout.notes.find((n) => n.id === "note-distance")!;
    expect(Object.values(landed).every((p) => inside(p, section))).toBe(true);
  });

  it("puts a new table and its reader under the sections", () => {
    const { written, layout } = rwanda();
    const landed = land(graphOf([...written, buffer("near", "schools")]), at());
    expect(landed).toEqual({ "src:schools": { x: 328, y: 624 }, near: { x: 568, y: 624 } });
    expect(Math.max(...layout.notes.map((n) => n.y + n.h))).toBeLessThanOrEqual(624);
  });
});
