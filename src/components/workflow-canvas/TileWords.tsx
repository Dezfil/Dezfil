"use client";

import { createContext, useContext, useMemo, type ReactNode } from "react";
import { useStore } from "@xyflow/react";
import { NAME_GAP, SQUARE, TILE_W } from "./tile-geometry";
import { NAME_TEXT, UNDER_TEXT, nameRooms, spills, type NameRoom } from "./name-room";
import { isMemberNode, type FlowNode } from "./to-flow";
import { FAR_ZOOM } from "./view";
import styles from "./WorkflowCanvas.module.css";

/**
 * The words under a tile: its name, a line under it and what else is true of
 * it. At rest they keep to the room the tiles around leave them; the tile a
 * person points at, focuses or selects shows them whole, over what stands
 * there. The style sheet does that, from what is marked here.
 */

type Rooms = { zoom: number; rooms: ReadonlyMap<string, NameRoom> };
const NameRoomsContext = createContext<Rooms>({ zoom: 1, rooms: new Map() });
const OWN_WIDTH: NameRoom = { width: TILE_W, lines: Infinity };

/** The room every tile has at this zoom, worked out once for all of them. */
export function NameRooms({ nodes, children }: { nodes: FlowNode[]; children: ReactNode }) {
  const zoom = useStore((s) => s.transform[2]);
  const value = useMemo<Rooms>(() => {
    let [left, right] = [Infinity, -Infinity];
    for (const n of nodes) {
      left = Math.min(left, n.position.x);
      right = Math.max(right, n.position.x + (isMemberNode(n) ? TILE_W : n.data.note.w));
    }
    const tiles = nodes.filter(isMemberNode).map(({ id, position }) => ({ id, x: position.x, y: position.y }));
    return { zoom, rooms: nameRooms(tiles, { left, right }, zoom) };
  }, [nodes, zoom]);
  return <NameRoomsContext.Provider value={value}>{children}</NameRoomsContext.Provider>;
}

export function TileWords({ id, name, under, marks = 0, children }: {
  id: string;
  /** The first two lines' text, to tell whether they fit. */
  name: string;
  under: string;
  /** How many lines stand below those two. */
  marks?: number;
  children: ReactNode;
}) {
  const { zoom, rooms } = useContext(NameRoomsContext);
  const room = rooms.get(id) ?? OWN_WIDTH;
  const short = room.lines < 2 + marks;
  const cut = short || zoom < FAR_ZOOM || spills(name, NAME_TEXT, zoom, room.width) || spills(under, UNDER_TEXT, zoom, room.width);
  return (
    <span
      className={styles.tLabel}
      data-tile-words
      data-crowded={room.width === 0 || undefined}
      data-short={short || undefined}
      data-cut={cut || undefined}
      style={{ top: SQUARE.y + SQUARE.h + NAME_GAP, "--name-room": `${Math.round(room.width)}px` } as React.CSSProperties}
    >
      {children}
    </span>
  );
}
