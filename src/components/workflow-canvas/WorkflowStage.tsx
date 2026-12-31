"use client";
import { useMemo, useState, type ComponentProps, type ReactNode } from "react";
import { ReactFlow, type ReactFlowProps } from "@xyflow/react";
import { BadgeNode } from "./BadgeNode";
import { SourceNode } from "./SourceNode";
import { NoteNode } from "./NoteNode";
import { NodeHint } from "./NodeHint";
import { NameRooms } from "./TileWords";
import { ConnectionLine, ReadEdge } from "./ReadEdge";
import { NoteActionsContext } from "./note-actions";
import { CanvasGrid } from "./CanvasGrid";
import { useTellPage } from "./CanvasAside";
import { CanvasSaveStatus } from "./CanvasSaveStatus";
import { GRID } from "./arrange";
import type { FlowNode, ReadFlowEdge } from "./to-flow";
import { MAX_ZOOM, MIN_ZOOM, fitOptions } from "./view";
import { readRailShift } from "../rail-mode";
import { useCanvasRecovery } from "./WorkflowRecovery";
import { useLineWays } from "./use-line-ways";
import { layoutOnCanvas, markUnsavedNodes, withLandings, withOpeningPositions } from "./unsaved-layout";
import { SavedPositionGhosts } from "./SavedPositionGhosts";
import { useUnsavedChanges } from "./use-unsaved-changes";
import { useWorkflowStates } from "./workflow-states";
import styles from "./WorkflowCanvas.module.css";

const NODE_TYPES = { badge: BadgeNode, source: SourceNode, note: NoteNode };
const EDGE_TYPES = { read: ReadEdge };
const NO_EDGES: ReadFlowEdge[] = [];
const NO_NODES: FlowNode[] = [];
/** What an open panel takes of the canvas: its width and the gap beside it. */
const PANEL_ROOM = 330;
const ARIA = {
  "node.a11yDescription.default":
    "Press Enter or Space to select. The arrow keys move a selected node; Escape clears the selection.",
  "node.a11yDescription.keyboardDisabled": "Press Enter or Space to select.",
  "node.a11yDescription.ariaLiveMessage": ({
    direction,
    x,
    y,
  }: {
    direction: string;
    x: number;
    y: number;
  }) => `Moved ${direction} to ${Math.round(x)}, ${Math.round(y)}.`,
  "edge.a11yDescription.default": "",
  "handle.ariaLabel": "Port",
} as const;

type Props = ReactFlowProps<FlowNode, ReadFlowEdge> & {
  view: "full" | "framed"; panel: boolean; reserve: number; helperRight: number;
  locked: boolean; noteMode: boolean;
  noteActions: ComponentProps<typeof NoteActionsContext.Provider>["value"];
  /** The stage's controls, drawn before the nodes. */
  controls: ReactNode;
  children: ReactNode;
};

/** Stage and node presentation, separate from editor ordering and history. */
export function WorkflowStage({ view, panel, reserve, helperRight, locked, noteMode, noteActions, controls, children, ...flowProps }: Props) {
  const recovery = useCanvasRecovery();
  const [opening] = useState(flowProps.nodes ?? []);
  // The last layout the server took, asked for once a save was refused (the
  // marks) or failed (the card names the change).
  const failed = useWorkflowStates().failedSave !== null;
  const accepted = recovery.stale || failed ? recovery.document?.layout ?? null : null;
  const shown = flowProps.nodes ?? NO_NODES, lines = flowProps.edges ?? NO_EDGES;
  const saved = useMemo(() => (accepted ? withOpeningPositions(accepted, opening, lines) : null), [accepted, lines, opening]);
  const reloaded = useMemo(() => (saved ? withLandings(saved, shown, lines) : null), [lines, saved, shown]);
  const changes = useUnsavedChanges(shown, reloaded, recovery.stale || failed);
  useTellPage({ unsaved: changes, layout: layoutOnCanvas(shown) });
  const marked = recovery.stale ? saved : null;
  const nodes = markUnsavedNodes(shown, marked, changes);
  const edges = useLineWays(nodes, lines);
  return <>
    {/* The controls come first in the page's order, which is the order Tab
        walks: from the last of them, the lock, the next press reaches a
        node instead of leaving the canvas. They are positioned over the
        canvas, so their place here moves nothing on screen. */}
    {controls}
    <NoteActionsContext.Provider value={noteActions}>
    <NameRooms nodes={shown}>
        <ReactFlow<FlowNode, ReadFlowEdge>
          {...flowProps}
          nodes={nodes}
          edges={edges}
          className={styles.flow}
          nodeTypes={NODE_TYPES}
          edgeTypes={EDGE_TYPES}
          connectionLineComponent={ConnectionLine}
          fitView
          fitViewOptions={fitOptions(view, panel, reserve, helperRight, readRailShift())}
          minZoom={MIN_ZOOM}
          maxZoom={MAX_ZOOM}
          snapToGrid
          snapGrid={[GRID, GRID]}
          nodesDraggable={!locked}
          nodesConnectable={!locked}
          edgesFocusable={false}
          edgesReconnectable={!locked}
          connectionRadius={24}
          reconnectRadius={24}
          deleteKeyCode={null}
          multiSelectionKeyCode={null}
          selectionOnDrag={false}
          panOnDrag={!noteMode}
          zIndexMode="manual"
          proOptions={{ hideAttribution: true }}
          ariaLabelConfig={ARIA}
          aria-label="Workflow canvas"
        >
          <CanvasGrid />
          <SavedPositionGhosts nodes={nodes} layout={marked} />
        </ReactFlow>
    </NameRooms>
    </NoteActionsContext.Provider>
    <NodeHint nodes={shown} />
    {children}
    <CanvasSaveStatus changes={changes} covered={(panel ? PANEL_ROOM : 0) + helperRight} />
  </>;
}
