import { describe, expect, it } from "vitest";
import { arrangeByDependency, type Positions } from "./arrange";
import {
  BIKES,
  DISTRICTS,
  POPULATION,
  RACKS,
  RACKS_ARRANGED,
  buffer,
  graphOf,
  joinByKey,
  largeByHand,
  madeUp,
  numbers,
  rwanda,
  spatialJoin,
  sql,
} from "./canvas-fixtures";
import type { CanvasGraph } from "./graph";
import { lineWays, standingOn, type WayLine, type WayTile } from "./line-ways";
import { initialPositions } from "./placement";
import { referenceCurve } from "./ReadEdge";
import { lineEnd, lineStart, tileParts } from "./tile-geometry";
import { cross, judge, levelDistance, levelRuns, nearestOf } from "./way-checker";

/**
 * Which lines bend, and that none that does comes near anything. The lines
 * are judged from the paths they draw, by a checker of its own.
 */

type Canvas = { tiles: WayTile[]; lines: WayLine[] };
/** A graph's tiles where they stand. A table is only there when something
 * reads it; a reader without a place is left off, with its lines. */
function canvas(graph: CanvasGraph, at: Positions): Canvas {
  const { tiles, lines } = standingOn(graph.members, graph.edges, at);
  return { tiles, lines: lines.filter((l) => at[l.from] && at[l.to]) };
}
const inRow = (ids: string[], y = 40): Positions => Object.fromEntries(ids.map((id, i) => [id, { x: 48 + 240 * i, y }]));
const nameOf = (line: WayLine) => `${line.from.replace("src:", "")} to ${line.to}`;

/** The curve a line has today, as text. */
function curveOf(line: WayLine, { tiles }: Canvas): string {
  const from = tiles.find((t) => t.id === line.from)!;
  const to = tiles.find((t) => t.id === line.to)!;
  const start = lineStart(from);
  const end = lineEnd(to, line.entry);
  return referenceCurve(start.x, start.y, end.x, end.y).path;
}

const block = (across: number, down: number): Canvas => ({
  tiles: Array.from({ length: 25 }, (_, i) => ({ id: `${i % 5} ${Math.floor(i / 5)}`, kind: "node" as const, x: 48 + across * (i % 5), y: 40 + down * Math.floor(i / 5) })),
  lines: [{ id: "line", from: "0 2", to: "2 2", entry: { index: 0, count: 1 } }],
});
/** A table and a reader so far apart, five tables in a column between them. */
const pastFive = (apart: number): Canvas =>
  canvas(graphOf([buffer("reader", "table"), sql("others", "a", "b", "c", "d", "e")]), {
    "src:table": { x: 0, y: 296 },
    reader: { x: apart, y: 296 },
    ...Object.fromEntries(["a", "b", "c", "d", "e"].map((name, i) => [`src:${name}`, { x: 288, y: 40 + 128 * i }])),
  });

const shipped = () => {
  const { written, layout } = rwanda();
  const at: Positions = { ...layout.steps, ...Object.fromEntries(Object.entries(layout.sources).map(([name, p]) => [`src:${name}`, p])) };
  return { written, at };
};
const withTwo = [sql("one", "nearest_facility"), buffer("two", "nearest_facility")];

/** Each canvas, and the lines on it that bend. */
const canvases: Record<string, { on: Canvas; bend: string[]; none?: string[] }> = {
  "three tables and two joins in one row": {
    on: canvas(graphOf(RACKS), inRow([DISTRICTS, BIKES, POPULATION, "joined", "keyed"])),
    bend: ["berlin_districts to joined", "bike_racks to joined", "district_population to keyed"],
  },
  "the same, arranged": { on: canvas(graphOf(RACKS), RACKS_ARRANGED), bend: ["district_population to keyed"] },
  "the same, one table moved down": {
    on: canvas(graphOf(RACKS), { ...RACKS_ARRANGED, [POPULATION]: { x: 48, y: 424 } }),
    bend: ["district_population to keyed"],
  },
  "the shipped example": { on: canvas(graphOf(shipped().written), shipped().at), bend: [] },
  "the shipped example, arranged": {
    on: (() => {
      const graph = graphOf(shipped().written);
      return canvas(graph, arrangeByDependency(graph.members, graph.edges));
    })(),
    bend: ["health_facilities to nearest_facility", "district_people to district_access"],
  },
  "the shipped example with two more steps": {
    on: canvas(graphOf([...shipped().written, ...withTwo]), { ...shipped().at, one: { x: 920, y: 320 }, two: { x: 920, y: 464 } }),
    bend: ["districts to district_people", "cell_centres to district_people", "nearest_facility to two"],
  },
  "one table read by both inputs, a tile between": {
    on: canvas(graphOf([joinByKey("both", "table", "table"), buffer("other", "between")]), {
      ...inRow(["src:table", "src:between", "both"]),
    }),
    bend: ["table to both", "table to both"],
  },
  "a step left of what it reads, a tile between": {
    on: canvas(graphOf([buffer("reader", "table"), buffer("other", "between")]), { ...inRow(["reader", "src:between", "src:table"]) }),
    bend: ["table to reader"],
  },
  "a step left of what it reads, nothing between": {
    on: canvas(graphOf([buffer("reader", "table")]), inRow(["reader", "src:table"])),
    bend: ["table to reader"],
  },
  "a step put in between, linked back into a join": {
    on: canvas(graphOf([buffer("inserted", "bike_racks"), spatialJoin("joined", "berlin_districts", "inserted"), RACKS[1]]), {
      ...RACKS_ARRANGED,
      inserted: { x: 288, y: 328 },
    }),
    bend: ["inserted to joined", "district_population to keyed"],
  },
  "over one tile and under the next": {
    on: canvas(graphOf([buffer("reader", "table"), sql("others", "a", "b")]), {
      "src:table": { x: 48, y: 40 },
      "src:a": { x: 288, y: 72 },
      "src:b": { x: 528, y: -20 },
      reader: { x: 768, y: 40 },
    }),
    bend: ["table to reader"],
  },
  "a block too tight to get out of": { on: block(160, 128), bend: [], none: ["0 2 to 2 2"] },
  "the same block with room": { on: block(176, 152), bend: ["0 2 to 2 2"] },
  "past five tables, 600 longer than a long run": { on: pastFive(1440), bend: ["table to reader"] },
  "past five tables, 600 longer than a shorter run": { on: pastFive(1200), bend: [], none: ["table to reader"] },
  // Going under both columns has fewer turns but is 413 longer than the
  // straight run; over the first and under the second is 389.
  "past two columns, the short way with more turns": {
    on: canvas(graphOf([buffer("reader", "table"), sql("others", "a", "b", "c", "d", "e")]), {
      "src:table": { x: 0, y: 0 },
      reader: { x: 720, y: 0 },
      "src:a": { x: 240, y: -8 },
      "src:b": { x: 240, y: 120 },
      "src:c": { x: 480, y: -200 },
      "src:d": { x: 480, y: -72 },
      "src:e": { x: 480, y: 56 },
    }),
    bend: ["table to reader"],
  },
  // Names side by side, squares 72 apart: the port has a way out between them.
  "a tile right beside the table": {
    on: canvas(graphOf([buffer("reader", "table"), buffer("other", "between")]), {
      "src:table": { x: 0, y: 0 },
      "src:between": { x: 144, y: 0 },
      reader: { x: 480, y: 0 },
    }),
    bend: ["table to reader"],
  },
  // Whole tiles, as wide as their names, shut every gap between these four.
  // Beside the squares there is room, 149 longer than the straight run.
  "a gap that only the names narrow": {
    on: canvas(graphOf([buffer("reader", "table"), sql("others", "a", "b", "c", "d")]), {
      "src:table": { x: 0, y: 0 },
      reader: { x: 720, y: 0 },
      "src:a": { x: 240, y: 0 },
      "src:b": { x: 240, y: 128 },
      "src:c": { x: 392, y: -56 },
      "src:d": { x: 392, y: -184 },
    }),
    bend: ["table to reader"],
  },
  // 24 between the squares. A table has no port on its left to keep free.
  "a table so near that only its missing port was in the way": {
    on: canvas(graphOf([buffer("reader", "table"), buffer("other", "between")]), {
      "src:table": { x: 0, y: 0 },
      "src:between": { x: 96, y: 0 },
      reader: { x: 480, y: 0 },
    }),
    bend: ["table to reader"],
  },
  "a tile over the table's port": {
    on: canvas(graphOf([buffer("reader", "table"), buffer("other", "between")]), {
      "src:table": { x: 48, y: 40 },
      "src:between": { x: 120, y: 48 },
      reader: { x: 528, y: 40 },
    }),
    bend: [],
    none: ["table to reader"],
  },
  // 6 between that tile's square and the port, too little to turn in.
  "a tile against the reader's port": {
    on: canvas(graphOf([buffer("reader", "table"), buffer("other", "between")]), {
      "src:table": { x: 48, y: 40 },
      "src:between": { x: 440, y: 40 },
      reader: { x: 528, y: 40 },
    }),
    bend: [],
    none: ["table to reader"],
  },
};

describe("which lines bend", () => {
  it.each(Object.entries(canvases))("%s", (_, { on, bend, none = [] }) => {
    const { ways } = lineWays(on.tiles, on.lines);
    expect(on.lines.filter((l) => ways.has(l.id)).map(nameOf)).toEqual(bend);
    for (const line of on.lines) {
      // Every line that bends had to, and one that keeps its curve is clear
      // unless there is no good way.
      const through = judge(curveOf(line, on), line, on.tiles).through;
      if (ways.has(line.id) || none.includes(nameOf(line))) expect(through, nameOf(line)).not.toEqual([]);
      else expect(through, nameOf(line)).toEqual([]);
    }
  });

  it("a tile so far out that a turn's width is lost in its place keeps its line's curve", () => {
    // An API caller may save any number: from 1e17 on, the few units a line
    // needs before a port are no part of the number any more.
    for (const far of [1e15, 1e16, 1e17, 1e20, 1e300]) {
      for (const at of [{ x: far, y: 0 }, { x: 480, y: far }, { x: -far, y: 0 }, { x: far, y: far }]) {
        const on = canvas(graphOf([buffer("reader", "table"), buffer("other", "between")]), { "src:table": { x: 0, y: 0 }, "src:between": { x: 240, y: 0 }, reader: at });
        const { ways } = lineWays(on.tiles, on.lines);
        for (const way of ways.values()) expect(way.path, JSON.stringify(at)).toMatch(/^M114 36 L[-+.\de ]+ (C[-+.\de ]+ (L[-+.\de ]+ )?)*L[-+.\de ]+$/);
      }
    }
    const lost = canvas(graphOf([buffer("reader", "table"), buffer("other", "between")]), { "src:table": { x: 0, y: 0 }, "src:between": { x: 240, y: 0 }, reader: { x: 1e20, y: 0 } });
    expect(lineWays(lost.tiles, lost.lines).ways.size).toBe(0);
  });

  it("none on a canvas too large to look for ways", () => {
    const row = canvases["three tables and two joins in one row"].on;
    const far = (count: number): WayTile[] => Array.from({ length: count }, (_, i) => ({ id: `far ${i}`, kind: "node", x: 3000 + 157 * i, y: 3000 + 139 * i }));
    expect(lineWays([...row.tiles, ...far(200)], row.lines).ways.size).toBe(3);
    const none = lineWays([...row.tiles, ...far(2000)], row.lines);
    expect([none.ways.size, none.steps]).toEqual([0, 0]);
  });

  it("the badge alone is enough, and only a step wears one", () => {
    // Each curve passes just over the middle tile's square, through where a
    // badge sits on its corner.
    const over = (kind: "node" | "source"): Canvas => ({
      tiles: [
        { id: "from", kind: "source", x: 0, y: -40 },
        { id: "between", kind, x: 240, y: 0 },
        { id: "to", kind: "node", x: 480, y: -40 },
      ],
      lines: [{ id: "line", from: "from", to: "to", entry: { index: 0, count: 1 } }],
    });
    expect(judge(curveOf(over("node").lines[0], over("node")), over("node").lines[0], over("node").tiles).through).toEqual(["between badge"]);
    expect([...lineWays(over("node").tiles, over("node").lines).ways.keys()]).toEqual(["line"]);
    expect(lineWays(over("source").tiles, over("source").lines).ways.size).toBe(0);
  });
});

/** Made-up canvases of every kind, the same on every run. */
function madeUpCanvases(count: number): { name: string; on: Canvas }[] {
  const snap = (v: number) => Math.round(v / 8) * 8;
  const kinds: Record<string, (next: () => number, base: Positions) => Positions> = {
    arranged: (_, base) => base,
    "moved a little": (next, base) => Object.fromEntries(Object.entries(base).map(([id, p]) => [id, { x: p.x + snap((next() - 0.5) * 112), y: p.y + snap((next() - 0.5) * 80) }])),
    "off the grid": (next, base) => Object.fromEntries(Object.entries(base).map(([id, p]) => [id, { x: p.x + (next() - 0.5) * 90.37, y: p.y + (next() - 0.5) * 61.7 }])),
    "close together": (next, base) => {
      const [x, y] = [(144 + 8 * Math.floor(next() * 8)) / 240, (116 + 4 * Math.floor(next() * 9)) / 144];
      return Object.fromEntries(Object.entries(base).map(([id, p]) => [id, { x: 48 + (p.x - 48) * x, y: 40 + (p.y - 40) * y }]));
    },
    "dropped anywhere": (next, base) => Object.fromEntries(Object.keys(base).map((id) => [id, { x: snap(next() * 900), y: snap(next() * 700) }])),
    "in two stacks": (next, base) => Object.fromEntries(Object.keys(base).map((id, i) => [id, { x: 48 + (next() < 0.5 ? 0 : 176 + snap(next() * 32)), y: 40 + i * (120 + snap(next() * 40)) }])),
  };
  return Object.entries(kinds).flatMap(([name, place], k) =>
    Array.from({ length: count }, (_, i) => {
      const next = numbers(7919 * (i + 1) + 131 * k);
      const graph = graphOf(madeUp(next, 2 + Math.floor(next() * 6), 4 + Math.floor(next() * 16)));
      return { name: `${name}, ${i + 1}`, on: canvas(graph, place(next, arrangeByDependency(graph.members, graph.edges))) };
    }),
  );
}

describe("a bent line", () => {
  it("passes through nothing and stays 8 clear, its own two tiles included", () => {
    let bent = 0;
    const near: string[] = [];
    for (const { name, on } of [...Object.entries(canvases).map(([name, c]) => ({ name, on: c.on })), ...madeUpCanvases(12)]) {
      const { ways } = lineWays(on.tiles, on.lines);
      for (const line of on.lines) {
        const way = ways.get(line.id);
        if (!way) continue;
        bent += 1;
        const judged = judge(way.path, line, on.tiles);
        if (judged.through.length > 0 || judged.nearest < 7.98) near.push(`${name}: ${nameOf(line)}, ${judged.nearest} from ${judged.beside}, ${way.path}`);
      }
    }
    expect(near).toEqual([]);
    // Enough of them that the check means something.
    expect(bent).toBeGreaterThan(400);
  });

  it("runs from port to port", () => {
    for (const { on } of [...Object.values(canvases), ...madeUpCanvases(4)]) {
      for (const [id, way] of lineWays(on.tiles, on.lines).ways) {
        const line = on.lines.find((l) => l.id === id)!;
        const start = lineStart(on.tiles.find((t) => t.id === line.from)!);
        const end = lineEnd(on.tiles.find((t) => t.id === line.to)!, line.entry);
        expect(way).toMatchObject({ start, end });
        const [, x, y] = /^M(\S+) (\S+) /.exec(way.path)!.map(Number);
        const [, endX, endY] = / (?:L)?(\S+) (\S+)$/.exec(way.path)!.map(Number);
        expect([x - start.x, y - start.y, endX - end.x, endY - end.y].every((d) => Math.abs(d) < 0.01), way.path).toBe(true);
      }
    }
  });

  it("goes over the tiles in one row", () => {
    const { on } = canvases["three tables and two joins in one row"];
    for (const way of lineWays(on.tiles, on.lines).ways.values()) expect(Math.min(...levelRuns(way.path).map((r) => r.y))).toBeLessThan(40);
  });

  it("turns in the gap before the reader as one soft curve, 80 wide", () => {
    // The moved table's line runs along its own row and turns up between 440
    // and 520, in the middle of the gap before the last step.
    const { on } = canvases["the same, one table moved down"];
    const [way] = lineWays(on.tiles, on.lines).ways.values();
    expect(way.path).toBe("M162 460 L440 460 C480 460 480 228 520 228 L554 228");
  });

  it("bends twice where it has to", () => {
    const { on } = canvases["over one tile and under the next"];
    const [way] = lineWays(on.tiles, on.lines).ways.values();
    expect(levelRuns(way.path).map((r) => r.y)).toEqual([76, 64, 102.5, 76]);
  });

  it("carries its word on the longest level run that is left between the turns", () => {
    const { on } = canvases["the same, one table moved down"];
    const [way] = lineWays(on.tiles, on.lines).ways.values();
    expect(way.word).toEqual({ x: (162 + 440) / 2, y: 460 });
    // The first run is the short one here: the word sits over the tiles.
    const row = canvases["three tables and two joins in one row"].on;
    for (const over of lineWays(row.tiles, row.lines).ways.values()) expect(over.word.y).toBe(Math.min(...levelRuns(over.path).map((r) => r.y)));
  });

  it("leaves a word 16 high room on that run", () => {
    // The box ends where the run does; a word no longer than its run is
    // inside it.
    const covered: string[] = [];
    for (const { name, on } of [...Object.entries(canvases).map(([name, c]) => ({ name, on: c.on })), ...madeUpCanvases(6)]) {
      for (const [id, { word, path }] of lineWays(on.tiles, on.lines).ways) {
        const runs = levelRuns(path);
        const run = runs.find((r) => Math.abs(r.y - word.y) < 0.02 && Math.abs((r.from + r.to) / 2 - word.x) < 0.02);
        expect(run, `${name}: ${path}`).toBeDefined();
        expect(run!.to - run!.from).toBeGreaterThan(Math.max(...runs.map((r) => r.to - r.from)) - 1);
        const box = { left: run!.from, right: run!.to, top: word.y - 8, bottom: word.y + 8 };
        for (const tile of on.tiles) {
          for (const part of tileParts(tile.kind, tile)) {
            const over = Math.min(box.bottom, part.bottom) - Math.max(box.top, part.top) > 0.05 && Math.min(box.right, part.right) - Math.max(box.left, part.left) > 0.05;
            if (over) covered.push(`${name}: ${id} over ${tile.id}`);
          }
        }
      }
    }
    expect(covered).toEqual([]);
  });
});

describe("bent lines beside each other", () => {
  const pathsOf = (on: Canvas) => {
    const { ways } = lineWays(on.tiles, on.lines);
    return on.lines.flatMap((l) => (ways.has(l.id) ? [{ name: nameOf(l), path: ways.get(l.id)!.path }] : []));
  };

  it("run 12 apart into one join and do not cross", () => {
    const [districts, racks] = pathsOf(canvases["three tables and two joins in one row"].on);
    expect(levelDistance(districts.path, racks.path)).toBe(12);
    expect(cross(districts.path, racks.path)).toBe(false);
  });

  it("part after the port they share and run 12 apart", () => {
    const [left, right] = pathsOf(canvases["one table read by both inputs, a tile between"].on);
    expect(levelDistance(left.path, right.path, { skipFirst: true })).toBe(12);
    expect(cross(left.path, right.path)).toBe(false);
  });

  it("run 12 apart over tiles that end at different heights", () => {
    // Over the table alone a line may run 5.5 lower than over the step, whose
    // badge stands out. The one that passes over the table and a step
    // makes room for the other, and a third beyond them moves along.
    const row = canvas(graphOf([buffer("near", "table"), buffer("far", "table"), buffer("farther", "table"), buffer("other", "between")]), inRow(["src:table", "src:between", "near", "far", "farther"], 0));
    const [near, far, farther] = pathsOf(row).map(({ path }) => path);
    expect([near, far, farther].map((path) => Math.min(...levelRuns(path).map((r) => r.y)))).toEqual([-8, -20, -32]);
    expect([cross(near, far), cross(far, farther), cross(near, farther)]).toEqual([false, false, false]);
  });

  it("meet before a SQL step only after the last tile", () => {
    const row = canvas(graphOf([sql("reader", "a", "b", "c")]), inRow(["src:a", "src:b", "src:c", "reader"]));
    const [first, second] = pathsOf(row);
    // The last table ends at 672, its name's width counted.
    expect(levelDistance(first.path, second.path, { until: 672 })).toBe(12);
    // Two that could reach the step's height long before it stay apart too.
    const early = canvas(graphOf([sql("reader", "a", "b"), sql("others", "c", "d")]), {
      "src:a": { x: 0, y: -144 },
      "src:b": { x: 0, y: 144 },
      "src:c": { x: 240, y: -144 },
      "src:d": { x: 240, y: 144 },
      reader: { x: 720, y: 0 },
    });
    const [upper, lower] = pathsOf(early);
    expect([upper.name, lower.name]).toEqual(["a to reader", "b to reader"]);
    expect(levelDistance(upper.path, lower.path, { until: 384 })).toBe(12);
    expect(cross(upper.path, lower.path)).toBe(false);
  });

  // The step is 632 to the right of the tables, which leaves a gap from 384.
  const besideCurve: Record<string, Positions> = {
    "a level one, from under it": { "src:kept": { x: 0, y: 0 }, "src:bent": { x: 0, y: 144 }, "src:other": { x: 240, y: 144 }, reader: { x: 720, y: 0 } },
    "a level one, from over it": { "src:kept": { x: 0, y: 144 }, "src:bent": { x: 0, y: 0 }, "src:other": { x: 240, y: 0 }, reader: { x: 720, y: 144 } },
    "one from above": { "src:kept": { x: 0, y: 0 }, "src:bent": { x: 0, y: 288 }, "src:other": { x: 240, y: 288 }, reader: { x: 720, y: 144 } },
    "one from below": { "src:kept": { x: 0, y: 288 }, "src:bent": { x: 0, y: 0 }, "src:other": { x: 240, y: 0 }, reader: { x: 720, y: 144 } },
    "one from above, from above too": { "src:kept": { x: 0, y: 0 }, "src:bent": { x: 0, y: 144 }, "src:other": { x: 240, y: 144 }, reader: { x: 720, y: 288 } },
  };
  it.each(Object.entries(besideCurve))("meet one that keeps its curve only before the SQL step: %s", (_, at) => {
    const on = canvas(graphOf([sql("reader", "kept", "bent"), buffer("rest", "other")]), at);
    const { ways } = lineWays(on.tiles, on.lines);
    const [kept, bent] = on.lines;
    expect([ways.has(kept.id), ways.has(bent.id)]).toEqual([false, true]);
    const [curve, way] = [curveOf(kept, on), ways.get(bent.id)!.path];
    expect(nearestOf(curve, way, 600)).toBeGreaterThan(11.9);
    expect(cross(curve, way)).toBe(false);
  });

  it("find a side each beside a level one, from over and from under it", () => {
    const on = canvas(graphOf([sql("reader", "over", "kept", "under", "lowest"), sql("rest", "a", "b", "c")]), {
      "src:over": { x: 0, y: 0 },
      "src:kept": { x: 0, y: 144 },
      "src:under": { x: 0, y: 288 },
      "src:lowest": { x: 240, y: 432 },
      "src:a": { x: 240, y: 0 },
      "src:b": { x: 240, y: 288 },
      "src:c": { x: 480, y: 288 },
      reader: { x: 720, y: 144 },
    });
    const { ways } = lineWays(on.tiles, on.lines);
    expect(on.lines.filter((l) => !ways.has(l.id)).map(nameOf)).toEqual(["kept to reader"]);
    const drawn = on.lines.map((l) => ways.get(l.id)?.path ?? curveOf(l, on));
    for (const [i, a] of drawn.entries()) {
      for (const b of drawn.slice(i + 1)) {
        // Two that turn up side by side are a little nearer on the slant.
        expect(nearestOf(a, b, 600), `${a} and ${b}`).toBeGreaterThan(10);
        expect(cross(a, b), `${a} and ${b}`).toBe(false);
      }
    }
  });

  it("have 12 between two in one gap wherever 12 is free, from any row to any row", () => {
    const close: string[] = [];
    let pairs = 0;
    for (const row of [136, 144, 152, 168]) {
      // Between a name's foot and the next badge, 8 off both.
      const room = row - 114.5 - 5.5 - 16;
      for (let n = 0; n < 6 ** 4; n++) {
        const [a, b, p, q] = [n % 6, Math.floor(n / 6) % 6, Math.floor(n / 36) % 6, Math.floor(n / 216)];
        if (a >= b || p === q) continue;
        const tile = (id: string, kind: WayTile["kind"], x: number, at: number): WayTile => ({ id, kind, x, y: 40 + row * at });
        const tiles = [tile("a", "source", 48, a), tile("b", "source", 48, b), tile("p", "node", 528, p), tile("q", "node", 528, q), ...[0, 1, 2, 3, 4, 5].map((i) => tile(`m${i}`, "node", 288, i))];
        const line = (id: string, from: string, to: string): WayLine => ({ id, from, to, entry: { index: 0, count: 1 } });
        const { ways } = lineWays(tiles, [line("1", "a", "p"), line("2", "b", "q")]);
        if (ways.size < 2) continue;
        pairs += 1;
        const apart = levelDistance(ways.get("1")!.path, ways.get("2")!.path, { over: 100 });
        if (apart < Math.min(12, room < 4 ? 0 : room) - 0.05) close.push(`rows of ${row}: ${a} to ${p}, ${b} to ${q}: ${apart}`);
      }
    }
    expect(close).toEqual([]);
    expect(pairs).toBeGreaterThan(1000);
  });
});

describe("the same workflow draws the same lines", () => {
  it("whatever order its tiles and links are listed in", () => {
    for (const { name, on } of [...Object.entries(canvases).map(([name, c]) => ({ name, on: c.on })), ...madeUpCanvases(4)]) {
      const next = numbers(on.lines.length);
      const mixed = <T,>(list: T[]) => list.map((v) => [next(), v] as const).sort((a, b) => a[0] - b[0]).map(([, v]) => v);
      const again = lineWays(mixed(on.tiles), mixed(on.lines)).ways;
      expect(Object.fromEntries([...again].sort()), name).toEqual(Object.fromEntries([...lineWays(on.tiles, on.lines).ways].sort()));
    }
  });

  it("whatever its steps' states are", () => {
    const graph = graphOf(RACKS);
    const at = inRow([DISTRICTS, BIKES, POPULATION, "joined", "keyed"]);
    const running = graph.members.map((m) => (m.kind === "node" ? { ...m, state: { word: "running" as const, tone: m.state.tone, badge: "spinner" as const } } : m));
    expect(standingOn(running, graph.edges, at)).toEqual(standingOn(graph.members, graph.edges, at));
  });
});

describe("the tiles and links the ways are worked out from", () => {
  it("know a port by its place on the tile, and a table from a step", () => {
    const { tiles, lines } = canvas(graphOf([...RACKS, sql("more", "keyed")]), { ...initialPositions(graphOf(RACKS), { steps: {}, sources: {}, notes: [], updatedAt: null }), more: { x: 768, y: 184 } });
    expect(tiles.map((t) => [t.id, t.kind])).toEqual([[DISTRICTS, "source"], [BIKES, "source"], [POPULATION, "source"], ["joined", "node"], ["keyed", "node"], ["more", "node"]]);
    expect(lines.map((l) => [nameOf(l), l.entry])).toEqual([
      ["berlin_districts to joined", { index: 0, count: 2 }],
      ["bike_racks to joined", { index: 1, count: 2 }],
      ["joined to keyed", { index: 0, count: 2 }],
      ["district_population to keyed", { index: 1, count: 2 }],
      ["keyed to more", "sql"],
    ]);
  });
});

describe("lines nested over a row that rises towards both ends", () => {
  /** Each table on the left feeds the step as far to the right of the middle,
   * and each line hugs a tile 3 higher than the line inside it. */
  const nested = (count: number): Canvas => ({
    tiles: Array.from({ length: 2 * count + 1 }, (_, i) => i - count).map((i) => ({ id: `${i}`, kind: i < 0 ? "source" : "node", x: 168 * i, y: -3 * Math.abs(i) })),
    lines: Array.from({ length: count }, (_, i) => ({ id: `${i + 1}`, from: `${-i - 1}`, to: `${i + 1}`, entry: { index: 0, count: 1 } })),
  });

  it("stand 12 apart, and 25 of them take little work", () => {
    // Every line pushes all those outside it. Followed push by push, one more
    // line doubled the work, and 25 stopped the canvas for seconds.
    const { tiles, lines } = nested(25);
    const { ways, steps } = lineWays(tiles, lines);
    expect(lines.map((l) => ways.get(l.id)!.word.y)).toEqual(lines.map((_, i) => -13.5 - 12 * i));
    expect(steps).toBeLessThan(60_000);
  });
});

describe("a canvas of 100 tiles", () => {
  const { graph, at } = largeByHand();
  const { tiles, lines } = standingOn(graph.members, graph.edges, at);

  it("takes 200,000 to 270,000 steps of the search, the same on every machine", () => {
    expect([tiles.length, lines.length]).toEqual([100, 125]);
    const { ways, steps } = lineWays(tiles, lines);
    expect(ways.size).toBe(91);
    expect(steps).toBeLessThanOrEqual(270_000);
    // Far fewer would mean that they are not counted.
    expect(steps).toBeGreaterThan(200_000);
  });

  // A shared runner's time says nothing about the search; its steps do.
  it.skipIf(process.env.CI)("is worked out within 100 ms", () => {
    const times = Array.from({ length: 20 }, () => {
      const began = performance.now();
      lineWays(tiles, lines);
      return performance.now() - began;
    }).sort((a, b) => a - b);
    expect(times[10]).toBeLessThanOrEqual(100);
  });
});
