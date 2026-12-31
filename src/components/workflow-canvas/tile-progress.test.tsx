import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ReactFlowProvider, type NodeProps } from "@xyflow/react";
import { describe, expect, it } from "vitest";
import { OPERATIONS } from "@/lib/operations/catalog";
import type { WorkflowStep } from "../workflow-model";
import { BadgeNode } from "./BadgeNode";
import { RACKS, layoutOf, stepOf } from "./canvas-fixtures";
import { canvasGraph } from "./graph";
import { initialPositions } from "./placement";
import { flowNodes, type BadgeFlowNode, type FlowNode } from "./to-flow";
import { WorkflowFactsProvider, type WorkflowFacts } from "./workflow-facts";

/** What a step's tile says of a run and of a result, under its name. */

const RESULT = { id: "t_joined", name: "joined" } as NonNullable<WorkflowStep["output"]>;

const UNKNOWN_FACTS: WorkflowFacts = { id: "w", name: "Schools", owner: null, reader: null, ownerDeactivated: false, operations: [], drafts: null, newName: null, later: null, askLater: () => {} };

const nodesOf = (over: Partial<WorkflowStep> = {}) => {
  const layout = layoutOf({});
  const graph = canvasGraph({ steps: RACKS.map((w, i) => stepOf(w, i, i === 0 ? over : {})), layout, tables: null, operations: OPERATIONS });
  return flowNodes(graph, initialPositions(graph, layout));
};
const stepIn = (nodes: FlowNode[]) => nodes.find((n): n is BadgeFlowNode => n.id === "joined" && n.type === "badge")!;

const draw = (children: ReactNode) => renderToStaticMarkup(<ReactFlowProvider>{children}</ReactFlowProvider>);
const badge = (node: BadgeFlowNode) => <BadgeNode {...({ data: node.data, isConnectable: true } as unknown as NodeProps<BadgeFlowNode>)} />;
/** The line under the operation's name. */
const under = (html: string) => /<span class="[^"]*tOut[^"]*"[^>]*>([^<]*)<\/span>/.exec(html)?.[1];

describe("a step's line under its name", () => {
  const during = (state: string, condition: WorkflowStep["condition"] = "never_run") =>
    draw(badge(stepIn(nodesOf({ latestAttempt: { state } as WorkflowStep["latestAttempt"], condition, conditions: [condition] }))));

  it("says that a run is at it, or that it waits, in the queue too", () => {
    expect(under(during("running"))).toBe("Running");
    expect(during("running")).toContain('data-progress="running"');
    expect(under(during("queued"))).toBe("Waiting");
  });

  it("is the output's name in the code face before a run and after it", () => {
    const [before, after] = [draw(badge(stepIn(nodesOf()))), draw(badge(stepIn(nodesOf({ output: RESULT, condition: "current", conditions: ["current"] }))))];
    for (const html of [before, after]) {
      expect(under(html)).toBe("joined");
      expect(html).not.toContain("data-progress");
    }
    expect(before).toMatch(/class="[^"]*tOutName/);
    expect(during("running")).not.toContain("tOutName");
  });

  it("says that it waits while the run is at the steps before it", () => {
    const node = stepIn(nodesOf());
    const member = { ...node.data.member, state: { ...node.data.member.state, word: "waiting" as const } };
    expect(under(draw(badge({ ...node, data: { ...node.data, member } })))).toBe("Waiting");
  });

  it("says that a result is not available to the reader, under its name", () => {
    const html = draw(badge(stepIn(nodesOf({ condition: "output_unavailable", conditions: ["output_unavailable"] }))));
    expect(under(html)).toBe("joined");
    expect(html).toMatch(/data-output-hidden="true"[^>]*><svg[\s\S]*?<\/svg>Not available to you</);
    expect(draw(badge(stepIn(nodesOf())))).not.toContain("Not available to you");
  });

  it("says of the reader's own result on somebody else's workflow that it is not in the project", () => {
    const own = { ...RESULT, runner: { name: "Omar Haddad", sqlName: "omar" } };
    const facts = { ...UNKNOWN_FACTS, owner: { name: "Lena Berg", sqlName: "lena" }, reader: "omar" };
    const html = draw(<WorkflowFactsProvider value={facts}>{badge(stepIn(nodesOf({ output: own, condition: "output_unavailable", conditions: ["output_unavailable"] })))}</WorkflowFactsProvider>);
    expect(html).toMatch(/data-output-hidden="true"[^>]*><svg[\s\S]*?<\/svg>Not in the project</);
  });

  it("says it where another condition is the first one, and not while a run makes a new result", () => {
    const conditions: WorkflowStep["conditions"] = ["stale", "output_unavailable"];
    expect(draw(badge(stepIn(nodesOf({ condition: "stale", conditions }))))).toContain("Not available to you");
    const running = nodesOf({ condition: "stale", conditions, latestAttempt: { state: "running" } as WorkflowStep["latestAttempt"] });
    expect(draw(badge(stepIn(running)))).not.toContain("Not available to you");
  });
});
