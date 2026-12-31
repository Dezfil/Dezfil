"use client";

import { useWaits } from "../unsaved/use-waits";
import { DrawHintLine } from "./DrawHintLine";
import { setDrawSelection, useDrawMode, type DrawSelection } from "./draw-mode";
import { selectedHint } from "./draw-words";
import { useStageRoom } from "../../map/use-stage-room";
import styles from "./draw.module.css";

/**
 * The pill at the bottom centre: names a drawn shape that was selected
 * without drawing, and offers its delete. While drawing is on, the bar at
 * the top says the same under its tools.
 */
export function DrawPill({
  onDeleteSelected,
}: {
  onDeleteSelected: (selection: DrawSelection) => void;
}) {
  const mode = useDrawMode(), waits = useWaits();
  const room = useStageRoom();
  if (mode.open || !mode.selected) return null;
  return (
    <div className={styles.pill} role="status" ref={room.hold("shape")} data-picked-shape>
      <DrawHintLine
        hint={selectedHint(mode.selected, waits)}
        waits={waits}
        onDelete={onDeleteSelected}
      />
      <button
        type="button"
        className={styles.pillDelete}
        style={{ color: "var(--fg)", borderColor: "var(--fg-faint)" }}
        onClick={() => setDrawSelection(null)}
      >
        Done
      </button>
    </div>
  );
}
