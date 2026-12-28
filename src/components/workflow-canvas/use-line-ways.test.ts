import { beforeEach, describe, expect, it, vi } from "vitest";
import { OPERATIONS } from "@/lib/operations/catalog";
import { BIKES, DISTRICTS, POPULATION, RACKS, RACKS_ARRANGED, buffer, graphOf, layoutOf, note, stepOf } from "./canvas-fixtures";
import { canvasGraph, type CanvasGraph } from "./graph";
import { HookHarness } from "./hook-harness";
import { lineWays } from "./line-ways";
import { initialPositions, type LayoutRead } from "./placement";
import { reconcileNodes } from "./reconcile-nodes";
import { flowEdges, flowNodes, noteFlowNode, type FlowNode, type ReadFlowEdge } from "./to-flow";
import { useLineWays } from "./use-line-ways";

vi.mock("react", async (original) => ({ ...(await original<object>()), ...(await import("./hook-harness")).hookReact }));
vi.mock("./line-ways", async (original) => {
  const real = await original<typeof import("./line-ways")>();
  return { ...real, lineWays: vi.fn(real.lineWays) };
});

/**
 * When the ways are worked out, and what a line carries between two draws.
 */

const searches = vi.mocked(lineWays);
beforeEach(() => {
  searches.mockClear();
});

const row = { [DISTRICTS]: { x: 48, y: 40 }, [BIKES]: { x: 288, y: 40 }, [POPULATION]: { x: 528, y: 40 }, joined: { x: 768, y: 40 }, keyed: { x: 1008, y: 40 } };

/** An open page: its tiles and lines, and what the stage is given to draw. */
function page(graph: CanvasGraph, layout: LayoutRead) {
  const now = {
    nodes: [...flowNodes(graph, initialPositions(graph, layout)), ...layout.notes.map((n, i) => noteFlowNode(n, false, i))] as FlowNode[],
    edges: flowEdges(graph),
  };
  const drawn = new HookHarness(() => useLineWays(now.nodes, now.edges));
  const change = (next: Partial<typeof now>) => {
    Object.assign(now, next);
    return drawn.render();
  };
  return {
    now,
    lines: () => drawn.value,
    change,
    /** Changes one tile, as the library does. */
    tile: (id: string, more: Partial<FlowNode>) => change({ nodes: now.nodes.map((n) => (n.id === id ? ({ ...n, ...more } as FlowNode) : n)) }),
  };
}
const bends = (edges: ReadFlowEdge[]) => Object.fromEntries(edges.flatMap((e) => (e.data?.way ? [[e.id, e.data.way.path]] : [])));
const paths = (edges: ReadFlowEdge[]) => Object.fromEntries(edges.map((e) => [e.id, e.data?.way?.path]));

describe("when the ways are worked out", () => {
  it("once for a page, and again only at a change of the tiles, their places or the links", () => {
    const graph = graphOf(RACKS);
    const open = page(graph, layoutOf(row));
    expect(Object.keys(bends(open.lines()))).toHaveLength(3);
    expect(searches).toHaveBeenCalledTimes(1);

    const before = open.lines();
    open.tile("joined", { selected: true });
    open.change({ nodes: [...open.now.nodes] });
    expect(open.lines()).toBe(before);
    // The same links, read again.
    open.change({ edges: flowEdges(graphOf(RACKS)) });
    expect(bends(open.lines())).toEqual(bends(before));
    expect(searches).toHaveBeenCalledTimes(1);

    open.tile("joined", { position: { x: 768, y: 184 } });
    expect(searches).toHaveBeenCalledTimes(2);
    open.change({ edges: open.now.edges.slice(1) });
    expect(searches).toHaveBeenCalledTimes(3);
  });

  it("not when a run changes the steps' states", () => {
    const graph = graphOf(RACKS);
    const open = page(graph, layoutOf(row));
    const running = graph.members.map((m) => (m.kind === "node" ? { ...m, state: { ...m.state, word: "running" as const } } : m));
    open.change({ nodes: flowNodes({ ...graph, members: running }, row) });
    expect(searches).toHaveBeenCalledTimes(1);
  });

  it("not when a note is dragged", () => {
    const open = page(graphOf(RACKS), layoutOf(row, [note()]));
    const before = open.lines();
    const id = open.now.nodes.at(-1)!.id;
    open.tile(id, { dragging: true, position: { x: 500, y: 900 } });
    open.tile(id, { dragging: false });
    expect(open.lines()).toBe(before);
    expect(searches).toHaveBeenCalledTimes(1);
  });

  it("and when that fails, every line keeps its curve and the canvas stands", () => {
    const told = vi.spyOn(console, "error").mockImplementation(() => {});
    const open = page(graphOf(RACKS), layoutOf(row));
    searches.mockImplementationOnce(() => {
      throw new Error("a fault in the search");
    });
    open.tile("joined", { position: { x: 768, y: 184 } });
    expect(open.lines()).toBe(open.now.edges);
    expect(told).toHaveBeenCalledTimes(1);
    // The next change is worked out again.
    open.tile("joined", { position: { x: 768, y: 40 } });
    expect(Object.keys(bends(open.lines()))).toHaveLength(3);
    told.mockRestore();
  });
});

describe("a drag", () => {
  it("changes the dragged tile's own lines and no other, until the drop", () => {
    const open = page(graphOf(RACKS), layoutOf(row));
    const before = paths(open.lines());
    // The table in the middle moves away: its line is a curve at once, and
    // the two that go over its place stay as they are.
    open.tile(BIKES, { dragging: true, position: { x: 288, y: 200 } });
    const own = open.now.edges.find((e) => e.source === BIKES)!.id;
    expect(paths(open.lines())).toEqual({ ...before, [own]: undefined });
    const held = open.lines();
    open.tile(BIKES, { position: { x: 288, y: 424 } });
    expect(open.lines()).toBe(held);
    expect(searches).toHaveBeenCalledTimes(1);

    open.tile(BIKES, { dragging: false });
    expect(searches).toHaveBeenCalledTimes(2);
    // The drop draws what a fresh page draws.
    const fresh = page(graphOf(RACKS), layoutOf({ ...row, [BIKES]: { x: 288, y: 424 } }));
    expect(paths(open.lines())).toEqual(paths(fresh.lines()));
    expect(paths(open.lines())).not.toEqual(before);
  });

  it("holds the other lines through a read of the workflow", () => {
    const layout = layoutOf(row);
    const open = page(graphOf(RACKS), layout);
    open.tile("keyed", { dragging: true, position: { x: 1008, y: 300 } });
    const during = paths(open.lines());
    // Another person's step arrives.
    const grown = graphOf([...RACKS, buffer("new", "bike_racks")]);
    open.change({ nodes: reconcileNodes(open.now.nodes, grown, layout, {}) as FlowNode[], edges: flowEdges(grown) });
    const after = paths(open.lines());
    for (const id of Object.keys(during)) expect(after[id], id).toBe(during[id]);
    expect(searches).toHaveBeenCalledTimes(1);
    open.tile("keyed", { dragging: false });
    expect(searches).toHaveBeenCalledTimes(2);
  });
});

describe("a line's look", () => {
  it("is the new one at once when a proposed link becomes real, on the way it has", () => {
    // An edit that waits fills the step's second input; applied, it is the
    // same link.
    const applied = RACKS.map((written, i) => stepOf(written, i));
    const { left, name } = applied[1].parameters;
    const waiting = [applied[0], { ...applied[1], parameters: { left, name }, proposedParameters: applied[1].parameters }];
    const read = (steps: typeof applied) => canvasGraph({ steps, layout: { steps: {}, sources: {} }, tables: null, operations: OPERATIONS });
    const open = page(read(waiting), layoutOf(RACKS_ARRANGED));
    const [line] = Object.entries(bends(open.lines()));
    const drawn = () => open.lines().find((e) => e.id === line[0])!;
    expect(drawn().data!.edge.time).toBe("proposed");

    open.change({ edges: flowEdges(read(applied)) });
    expect(drawn().data!.edge.time).toBe("present");
    expect(drawn().data!.way!.path).toBe(line[1]);
    expect(searches).toHaveBeenCalledTimes(1);
  });
});
