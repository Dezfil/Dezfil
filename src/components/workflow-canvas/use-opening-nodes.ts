"use client";

import { useState } from "react";
import type { CanvasGraph } from "./graph";
import { initialPositions, type LayoutRead } from "./placement";
import { flowNodes, noteFlowNode, type FlowNode } from "./to-flow";

/** The canvas's nodes, from where they open. That is worked out once: what
 * changes afterwards comes in by the read's own road. The notes are in the
 * first nodes too, so the first fit takes them into its bounds with the
 * members. */
export function useOpeningNodes(graph: CanvasGraph, layout: LayoutRead) {
  return useState<FlowNode[]>(() => [
    ...layout.notes.map((n, i) => noteFlowNode(n, false, i)),
    ...flowNodes(graph, initialPositions(graph, layout)),
  ]);
}
