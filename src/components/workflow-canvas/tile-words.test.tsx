import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ReactFlowProvider, type NodeProps } from "@xyflow/react";
import { describe, expect, it } from "vitest";
import { OPERATIONS } from "@/lib/operations/catalog";
import type { TableListing } from "../api";
import { BadgeNode } from "./BadgeNode";
import { BIKES, DISTRICTS, RACKS, layoutOf, spatialJoin, stepOf } from "./canvas-fixtures";
import { canvasGraph } from "./graph";
import { HintWords } from "./NodeHint";
import { initialPositions } from "./placement";
import { SourceNode } from "./SourceNode";
import { NameRooms } from "./TileWords";
import { flowNodes, type BadgeFlowNode, type FlowNode, type SourceFlowNode } from "./to-flow";

/** The words under a tile, as the canvas draws them. */

const nodesOf = (tables: TableListing[] | null = null, layout = layoutOf({})) => {
  const graph = canvasGraph({ steps: RACKS.map((w, i) => stepOf(w, i)), layout, tables, operations: OPERATIONS });
  return flowNodes(graph, initialPositions(graph, layout));
};
const stepIn = (nodes: FlowNode[], id = "joined") => nodes.find((n): n is BadgeFlowNode => n.id === id && n.type === "badge")!;

const draw = (children: ReactNode) => renderToStaticMarkup(<ReactFlowProvider>{children}</ReactFlowProvider>);
const badge = (node: BadgeFlowNode) => <BadgeNode {...({ data: node.data, isConnectable: true } as unknown as NodeProps<BadgeFlowNode>)} />;
/** The line under the operation's name. */
const under = (html: string) => /<span class="[^"]*tOut[^"]*"[^>]*>([^<]*)<\/span>/.exec(html)?.[1];

describe("a tile's words beside other tiles", () => {
  const label = (nodes: FlowNode[]) =>
    /<span class="[^"]*tLabel[^>]*>/.exec(draw(<NameRooms nodes={nodes}>{badge(stepIn(nodes))}</NameRooms>))![0];

  it("are marked as cut where a long name has a tile beside it, and whole where it stands alone", () => {
    const long = [spatialJoin("wf_collisions_by_district_2025", "berlin_districts", "bike_racks")];
    const placed = (x: number) => {
      const layout = layoutOf({ [DISTRICTS]: { x: 0, y: 0 }, [BIKES]: { x: 0, y: 400 }, [long[0].id]: { x, y: 0 } });
      const graph = canvasGraph({ steps: long.map((w, i) => stepOf(w, i)), layout, tables: null, operations: OPERATIONS });
      const nodes = flowNodes(graph, initialPositions(graph, layout));
      return /<span class="[^"]*tLabel[^>]*>/.exec(draw(<NameRooms nodes={nodes}>{badge(stepIn(nodes, long[0].id))}</NameRooms>))![0];
    };
    expect(placed(168)).toContain('data-cut="true"');
    expect(placed(600)).not.toContain("data-cut");
  });

  it("lose their second line where the next tile stands close below", () => {
    const at = (y: number) => layoutOf({ joined: { x: 288, y: 0 }, keyed: { x: 288, y }, [DISTRICTS]: { x: 0, y: 0 } });
    expect(label(nodesOf(null, at(96)))).toContain('data-short="true"');
    expect(label(nodesOf(null, at(240)))).not.toContain("data-short");
  });
});

describe("a source's words", () => {
  it("are its name and its rows", () => {
    const table = { id: "t_d", name: "berlin_districts", rowCount: 12, geometryColumn: null } as unknown as TableListing;
    const node = nodesOf([table]).find((n): n is SourceFlowNode => n.id === DISTRICTS)!;
    const html = draw(<SourceNode {...({ data: node.data, isConnectable: true } as unknown as NodeProps<SourceFlowNode>)} />);
    expect(html).toMatch(/srcName[^>]*>berlin_districts</);
    expect(under(html)).toBe("12 rows");
  });
});

describe("the dark hint of a step", () => {
  const member = stepIn(nodesOf()).data.member;
  const html = renderToStaticMarkup(<HintWords member={member} />);

  it("says every condition whole, then each input and what it is set to, from the top port down", () => {
    expect(html.startsWith(member.disclosure.replace(/'/g, "&#x27;"))).toBe(true);
    const inputs = [...html.matchAll(/data-hint-input="([^"]*)"[^>]*>([\s\S]*?)<\/span>(?=<span class="[^"]*hintInput|$)/g)].map((m) => m[2].replace(/<[^>]*>/g, ""));
    expect(inputs).toEqual(member.ports.map((p) => `${p.label}: ${p.value}`));
    expect(inputs.join()).toContain("bike_racks");
  });

  it("says which input is not set", () => {
    const [first, ...rest] = member.ports;
    expect(renderToStaticMarkup(<HintWords member={{ ...member, ports: [{ ...first, value: null }, ...rest] }} />)).toContain(`${first.label}: not set`);
  });

  it("is the step's description for assistive technology, and its inputs are the ports' names", () => {
    const tile = draw(badge(stepIn(nodesOf())));
    expect(tile).toMatch(/<span id="[^"]+" hidden="" data-disclosure="true">/);
    for (const p of member.ports) expect(tile).toContain(`aria-label="${p.label}: ${p.value}"`);
  });
});
