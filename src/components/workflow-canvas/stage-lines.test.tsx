import type { ComponentProps, ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { EdgeProps } from "@xyflow/react";
import { describe, expect, it, vi } from "vitest";
import { OPERATIONS } from "@/lib/operations/catalog";
import { POPULATION, RACKS, RACKS_ARRANGED, graphOf, layoutOf } from "./canvas-fixtures";
import { ReadEdge, referenceCurve } from "./ReadEdge";
import { TemplateCanvas } from "./template-canvas";
import { LINE_INTO_HEAD, PORT_INSET, lineEnd, lineStart } from "./tile-geometry";
import type { ReadFlowEdge } from "./to-flow";
import type { RecipeCoordinator } from "./use-recipe-edits";
import type { WorkflowRunner } from "./use-workflow-run";
import { ViewOnly } from "./view-only";
import type { WorkflowAssistant } from "./WorkflowAssistantHost";
import { WorkflowCanvas } from "./WorkflowCanvas";
import type { WorkflowStage } from "./WorkflowStage";

/**
 * The lines as the canvas draws them, on every kind of canvas: the owner's,
 * a Viewer's and a template's. The canvas and its stage are the real ones;
 * only the library's host is a stand-in, which draws each line with the
 * canvas's own component between the two ports, as the library does.
 */

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => {} }) }));
vi.mock("./CanvasPane", () => ({ CanvasPane: () => null }));
vi.mock("./CanvasResults", () => ({ CanvasResults: () => null }));
vi.mock("./CanvasGrid", () => ({ CanvasGrid: () => null }));
vi.mock("./CanvasFurniture", async (original) => ({
  ...(await original<typeof import("./CanvasFurniture")>()),
  CanvasFurniture: () => null,
}));
vi.mock("@xyflow/react", async (original) => {
  const flow = await original<typeof import("@xyflow/react")>();
  const updateNodeInternals = () => {};
  return {
    ...flow,
    useUpdateNodeInternals: () => updateNodeInternals,
    EdgeLabelRenderer: ({ children }: { children: ReactNode }) => <foreignObject>{children}</foreignObject>,
    ReactFlow: function FlowHost({ nodes = [], edges = [], edgeTypes }: ComponentProps<typeof WorkflowStage>) {
      const Line = edgeTypes!.read as typeof ReadEdge;
      const at = (id: string) => nodes.find((n) => n.id === id)!;
      return (
        <svg aria-label="Workflow canvas">
          {edges.map((e) => {
            const reader = at(e.target);
            const ports = reader.type === "badge" ? reader.data.member.ports : [];
            const start = lineStart(at(e.source).position);
            const end = lineEnd(reader.position, { index: ports.findIndex((p) => p.name === e.targetHandle), count: ports.length });
            return <g key={e.id} data-line={`${e.source} to ${e.target}`}>
              <Line {...props(e, start, end)} />
            </g>;
          })}
        </svg>
      );
    },
  };
});

/** What the library hands a line: the edge, and where its ports' boxes end. */
const props = (e: ReadFlowEdge, start: { x: number; y: number }, end: { x: number; y: number }) =>
  ({ ...e, sourceX: start.x + PORT_INSET, sourceY: start.y, targetX: end.x + LINE_INTO_HEAD - PORT_INSET, targetY: end.y }) as unknown as EdgeProps<ReadFlowEdge>;

const runner = {
  state: { runs: [], active: null, phase: "idle", ended: null, readFailure: null },
  unsettled: () => false,
} as unknown as WorkflowRunner;
const edits = {
  owned: () => ({}), setRetryPorts: () => {},
  document: { subscribe: () => () => {}, snapshot: () => false },
} as unknown as RecipeCoordinator;
const assistant = { open: false, band: "two" } as unknown as WorkflowAssistant;

const canvas = (
  <WorkflowCanvas
    id="w" graph={graphOf(RACKS)} layout={{ ...layoutOf(RACKS_ARRANGED), editRevision: "saved" }} tables={[]} operations={OPERATIONS}
    onSaveState={() => {}} onEditState={() => {}} onHistory={() => {}} onLayoutWritten={() => {}}
    edits={edits} onAddData={() => {}} addSourceRequest={null} runner={runner}
    onRunFrom={() => {}} onListingStale={() => {}} assistant={assistant} recipeName="Order"
  />
);
const seam = { read: async () => { throw new Error("not read here"); }, pane: <aside /> };
const canvases = {
  "the owner's": canvas,
  "a Viewer's": <ViewOnly value>{canvas}</ViewOnly>,
  "a template's": <ViewOnly value runs={false}><TemplateCanvas value={seam}>{canvas}</TemplateCanvas></ViewOnly>,
};

/** The lines a canvas draws, by their two tiles. */
function linesOf(node: ReactNode): Record<string, string> {
  const html = renderToStaticMarkup(node);
  return Object.fromEntries([...html.matchAll(/data-line="([^"]+)".*?<path[^>]* d="([^"]+)"/g)].map(([, name, path]) => [name, path]));
}

describe("the lines on a canvas", () => {
  it.each(Object.entries(canvases))("%s: one goes around the join, the others are curves", (_, node) => {
    const drawn = linesOf(node);
    expect(Object.keys(drawn)).toHaveLength(4);
    // Along its own row, below the join, and up in the gap before its reader.
    expect(drawn[`${POPULATION} to keyed`]).toBe("M162 364 L440 364 C480 364 480 228 520 228 L554 228");
    expect(drawn["src:berlin_districts to joined"]).toBe(referenceCurve(162, 76, 314, 212).path);
    expect(drawn["src:bike_racks to joined"]).toBe(referenceCurve(162, 220, 314, 228).path);
    expect(drawn["joined to keyed"]).toBe(referenceCurve(402, 220, 554, 212).path);
  });
});

describe("one bent line", () => {
  const [edge] = graphOf(RACKS).edges;
  const start = { x: 162, y: 364 };
  const end = { x: 554, y: 228 };
  const way = { start, end, path: "M162 364 L440 364 C480 364 480 228 520 228 L554 228", word: { x: 301, y: 364 } };
  const draw = (time: "present" | "proposed" | "lineage", from = start, to = end) =>
    renderToStaticMarkup(<svg><ReadEdge {...props({ id: "l", type: "read", source: "a", target: "b", data: { edge: { ...edge, time, stale: true }, lifted: true, way } }, from, to)} /></svg>);

  it("keeps its look and its arrowhead, whose tip is in the port", () => {
    const html = draw("proposed");
    expect(html).toContain(way.path);
    for (const look of ['data-time="proposed"', 'data-stale="true"', 'data-lifted="true"']) expect(html).toContain(look);
    expect(html).toContain('points="548,222.5 548,233.5 558,228"');
  });

  it("carries its word centred on its longest level run, and a curve above its middle", () => {
    const placeOf = (html: string) => /<span[^>]*style="transform:([^"]+)"[^>]*>([^<]+)</.exec(html)?.slice(1);
    expect(placeOf(draw("proposed"))).toEqual(["translate(-50%, -50%) translate(301px, 364px)", "proposed"]);
    expect(placeOf(draw("lineage"))).toEqual(["translate(-50%, -50%) translate(301px, 364px)", "built from"]);
    expect(draw("lineage")).toContain("data-bent");
    expect(placeOf(draw("present"))).toBeUndefined();
    const curve = draw("proposed", { x: 162, y: 300 });
    expect(placeOf(curve)).toEqual(["translate(-50%, -100%) translate(358px, 260px)", "proposed"]);
    expect(curve).not.toContain("data-bent");
  });

  it("is drawn on the curve when its ends are not where its ports are", () => {
    // Half a pixel of measuring is no move; a tile that moved a step is one.
    expect(draw("present", { x: 162.4, y: 364.5 })).toContain(way.path);
    for (const [from, to] of [[{ x: 170, y: 364 }, end], [{ x: 162, y: 372 }, end], [start, { x: 546, y: 228 }], [start, { x: 554, y: 236 }]]) {
      const html = draw("present", from, to);
      expect(html).not.toContain(way.path);
      expect(html).toContain(referenceCurve(from.x, from.y, to.x, to.y).path);
    }
  });
});
