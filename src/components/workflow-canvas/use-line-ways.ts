"use client";

import { useMemo, useState } from "react";
import { lineWays, standingOn, type Way } from "./line-ways";
import { positionsOf } from "./screen-positions";
import { isMemberNode, type FlowNode, type ReadFlowEdge } from "./to-flow";

type Standing = ReturnType<typeof standingOn>;
const NONE: ReadonlyMap<string, Way> = new Map();

/** The ways, or none when working them out fails: a line behind a tile is a
 * small thing, a canvas that does not open is not. */
function waysOf({ tiles, lines }: Standing): ReadonlyMap<string, Way> {
  try {
    return lineWays(tiles, lines).ways;
  } catch (error) {
    console.error("The lines' ways around the tiles could not be worked out.", error);
    return NONE;
  }
}

/**
 * The canvas's lines with the ways of those that bend around tiles.
 *
 * The ways are worked out when a tile's place, the tiles or the links
 * change, and at nothing else: not at a selection, a zoom, a run's state or
 * a line's look. While a tile is dragged nothing is worked out: its own
 * lines follow it on their curves, and every other line stays as it was
 * until the drop. Only the ways are kept from one draw to the next, never
 * the lines, so that a line changes its look on the way it has.
 */
export function useLineWays(nodes: FlowNode[], edges: ReadFlowEdge[]): ReadFlowEdge[] {
  const members = nodes.filter(isMemberNode);
  const dragged = JSON.stringify(members.flatMap((n) => (n.dragging ? [n.id] : [])));
  const standing = standingOn(
    members.map((n) => n.data.member),
    edges.flatMap((e) => (e.data ? [e.data.edge] : [])),
    positionsOf(members),
  );
  const at = JSON.stringify(standing);
  const work = () => ({ at, ways: waysOf(standing) });
  const [kept, keep] = useState(work);
  if (dragged === "[]" && kept.at !== at) keep(work());
  const { ways } = kept;
  return useMemo(() => {
    if (ways.size === 0) return edges;
    const moving = new Set<string>(JSON.parse(dragged));
    return edges.map((e) => {
      const way: Way | undefined = moving.has(e.source) || moving.has(e.target) ? undefined : ways.get(e.id);
      return way && e.data ? { ...e, data: { ...e.data, way } } : e;
    });
  }, [edges, ways, dragged]);
}
