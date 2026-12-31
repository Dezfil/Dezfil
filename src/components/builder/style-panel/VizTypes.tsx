"use client";

import { useState, type ReactNode } from "react";
import { vizTile, type GeometryKind, type VizType } from "../render-data";
import {
  VizArcIcon,
  VizClusterIcon,
  VizGridIcon,
  VizHeatmapIcon,
  VizHexbinIcon,
  VizIconIcon,
  VizLineIcon,
} from "../../ui/icons";
import { DRAWN_AS } from "../unsaved/layer-fields";
import { geometryTile } from "./geometry-tile";
import { ruledOut, VIZ_TYPES, whyMissing } from "./viz-types";
import panel from "../StylePanel.module.css";
import styles from "./VizTypes.module.css";

const ICONS: Record<Exclude<VizType, "points">, ReactNode> = {
  arc: <VizArcIcon />,
  line: <VizLineIcon />,
  cluster: <VizClusterIcon />,
  icon: <VizIconIcon />,
  hexbin: <VizHexbinIcon />,
  grid: <VizGridIcon />,
  heatmap: <VizHeatmapIcon />,
};

/** Columns of the grid, as `.segments` lays them. */
const COLUMNS = 4;

/**
 * The type grid. A type that does not work on the layer is disabled with a
 * reason; in a short panel a type the layer's data rules out is left out, and
 * one sentence says why.
 */
export function VizTypes({ source, type, kind, tooLarge, odPossible, fieldsKnown, short, onType }: {
  /** Which layer's query this is: what is known of its data holds until it changes. */
  source: string;
  type: VizType;
  kind: GeometryKind;
  /** Whether the layer has too many features for a type that draws every one
   * of them; null while it is being read. */
  tooLarge: boolean | null;
  odPossible: boolean;
  /** Whether the layer's fields have been read. */
  fieldsKnown: boolean;
  short: boolean;
  onType: (type: VizType) => void;
}) {
  // A non-points type draws cells or paths, but its BASE stays point data: the
  // geometry tile and the point-family tiles describe the base, not the
  // current render.
  const pointBase = type !== "points";
  // Picking a type reads the layer again; what its data rules out stands until
  // that answers, or every tile would come and go at each pick.
  const now = ruledOut(kind, fieldsKnown, { odPossible, pointBase });
  const [known, setKnown] = useState<{ source: string; out: readonly VizType[] } | null>(null);
  if (now && (known?.source !== source || known.out.join() !== now.join())) setKnown({ source, out: now });
  const out = now ?? (known?.source === source ? known.out : []);
  const [size, setSize] = useState<{ source: string; tooLarge: boolean } | null>(null);
  if (tooLarge !== null && (size?.source !== source || size.tooLarge !== tooLarge)) setSize({ source, tooLarge });
  const over = tooLarge ?? (size?.source === source && size.tooLarge);
  const missing = short ? out.filter((each) => each !== type) : [];
  const shown = VIZ_TYPES.filter((each) => !missing.includes(each));
  const why = whyMissing(missing);
  const left = (COLUMNS - (shown.length % COLUMNS)) % COLUMNS;
  return (
    <div className={panel.segments}>
      {shown.map((each) => {
        const face = each === "points"
          ? geometryTile(pointBase ? "point" : kind)
          : { icon: ICONS[each], label: DRAWN_AS[each] };
        const state = vizTile(kind, each, { tooLarge: over, odPossible, pointBase });
        return (
          <button
            key={each}
            className={panel.segment}
            data-active={type === each}
            disabled={!state.available}
            data-hint={state.available ? undefined : state.reason}
            data-hint-always={state.available ? undefined : ""}
            aria-describedby={state.available ? undefined : `viz-reason-${each}`}
            onClick={() => onType(each)}
          >
            {face.icon}
            {face.label}
            {!state.available && state.reason && (
              <span id={`viz-reason-${each}`} hidden>
                {state.reason}
              </span>
            )}
          </button>
        );
      })}
      {why && <p className={styles.why} data-beside={left > 1 ? left : undefined} data-types-missing>{why}</p>}
    </div>
  );
}
