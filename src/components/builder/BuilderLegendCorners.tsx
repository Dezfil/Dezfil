"use client";

import type { Dispatch, ReactNode, Ref, SetStateAction } from "react";
import { CORNERS, type Corner } from "@/lib/corners";
import {
  LegendPanel,
  type LegendTextTarget,
  type NamedStyle,
} from "../map/LegendPanel";
import { CornerDrag } from "./CornerDrag";
import styles from "./MapBuilder.module.css";

/** The builder's legend in its corner, and the quadrants a drag may drop it
 * in. Where the corner is, `use-stage-room` says: beside the buttons in a small
 * window, or at its own end of the widgets' column. Without the author's drag
 * and edit handlers the legend only reads. A host's `lead` has the top left
 * corner, and a legend there stands under it. */
export function BuilderLegendCorners({
  legendCorner,
  legendLayers,
  dragPreview,
  onPreview,
  onDrop,
  onTextClick,
  onLabelEdit,
  legendRef,
  leadRef,
  lead,
}: {
  legendCorner: Corner;
  legendLayers: NamedStyle[];
  dragPreview: Corner | null;
  onPreview?: Dispatch<SetStateAction<Corner | null>>;
  onDrop?: (corner: Corner) => void;
  onTextClick?: (target: LegendTextTarget) => void;
  onLabelEdit?: (layerId: string, line: string, value: string | null) => void;
  legendRef: Ref<HTMLDivElement>;
  leadRef: Ref<HTMLDivElement>;
  lead?: ReactNode;
}) {
  const panel = (
    <LegendPanel
      layers={legendLayers}
      onTextClick={onTextClick}
      onLabelEdit={onLabelEdit}
    />
  );
  return (
    <>
      {lead && (
        <div className={styles.overlayCorner} data-corner="top-left" ref={leadRef}>
          {lead}
        </div>
      )}
      <div
        // Another corner is another place: the box does not glide across the map.
        key={legendCorner}
        className={styles.overlayCorner}
        data-corner={legendCorner}
        ref={legendRef}
      >
        {onPreview && onDrop ? (
          <CornerDrag
            corner={legendCorner}
            onPreview={onPreview}
            onDrop={onDrop}
          >
            {panel}
          </CornerDrag>
        ) : (
          panel
        )}
      </div>
      {dragPreview && (
        <div className={styles.dropZones} aria-hidden>
          {CORNERS.map((corner) => (
            <div
              key={corner}
              className={styles.dropZone}
              data-corner={corner}
              data-active={corner === dragPreview}
            />
          ))}
        </div>
      )}
    </>
  );
}
