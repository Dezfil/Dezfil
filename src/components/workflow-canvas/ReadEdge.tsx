"use client";

import { BaseEdge, EdgeLabelRenderer, type ConnectionLineComponentProps, type EdgeProps } from "@xyflow/react";
import { curveReach, type Way } from "./line-ways";
import { LINE_INTO_HEAD, PORT_INSET } from "./tile-geometry";
import type { ReadFlowEdge } from "./to-flow";
import styles from "./WorkflowCanvas.module.css";

/**
 * The reference's curve (reference 13): a cubic from the output port to
 * the input port with horizontal tangents of 45% of the horizontal run,
 * never shorter than 40, so a short edge still leaves and lands level and
 * a long one bows gently; its word sits at the chord's middle.
 */
export function referenceCurve(sx: number, sy: number, tx: number, ty: number) {
  const dx = curveReach(sx, tx);
  return {
    path: `M${sx} ${sy} C${sx + dx} ${sy} ${tx - dx} ${ty} ${tx} ${ty}`,
    labelX: (sx + tx) / 2,
    labelY: (sy + ty) / 2,
  };
}

const HEAD_LENGTH = 10;

/** Whether a way still runs between these two ends. It is worked out from
 * the tiles' places, so for a moment after a tile moved, or on a tile the
 * library measures differently, it would miss its port; then the curve
 * stands in. */
function meets(way: Way, sx: number, sy: number, tx: number, ty: number): boolean {
  const near = (a: number, b: number) => Math.abs(a - b) <= 2;
  return near(way.start.x, sx) && near(way.start.y, sy) && near(way.end.x, tx) && near(way.end.y, ty);
}

/**
 * A read edge: the reference's curve from the producer's output port to the
 * reader's port or side, or its way around the tiles where the curve would
 * pass through one, with an arrowhead (10 by 11,
 * darker than the line), presented by three independent facts —
 * attachment (port or the SQL node's side), time (present, proposed,
 * lineage) and condition (broken, stale) — as reference 12's edge kinds.
 * Proposed and built-from carry their word: above the curve's middle, or on
 * the longest level run of a way.
 */
export function ReadEdge({ id, sourceX, sourceY, targetX, targetY, data }: EdgeProps<ReadFlowEdge>) {
  const e = data?.edge;
  const sx = sourceX - PORT_INSET;
  const tx = e?.attachment.kind === "sql" ? targetX : targetX + PORT_INSET;
  const end = tx - LINE_INTO_HEAD;
  const way = data?.way && meets(data.way, sx, sourceY, end, targetY) ? data.way : null;
  const curve = referenceCurve(sx, sourceY, end, targetY);
  const word = e?.time === "proposed" ? "proposed" : e?.time === "lineage" ? "built from" : null;
  return (
    <g
      className={styles.edge}
      data-sql={e?.attachment.kind === "sql" || undefined}
      data-time={e?.time}
      data-broken={e?.broken || undefined}
      data-stale={e?.stale || undefined}
      data-lifted={data?.lifted || undefined}
    >
      <BaseEdge id={id} path={way?.path ?? curve.path} className={styles.link} interactionWidth={0} />
      <polygon className={styles.arrow} points={`${tx - HEAD_LENGTH},${targetY - 5.5} ${tx - HEAD_LENGTH},${targetY + 5.5} ${tx},${targetY}`} />
      {word ? (
        <EdgeLabelRenderer>
          <span
            className={styles.edgeWord}
            data-time={e?.time}
            data-bent={way ? true : undefined}
            style={{
              transform: way
                ? `translate(-50%, -50%) translate(${way.word.x}px, ${way.word.y}px)`
                : `translate(-50%, -100%) translate(${curve.labelX}px, ${curve.labelY - 4}px)`,
            }}
          >
            {word}
          </span>
        </EdgeLabelRenderer>
      ) : null}
    </g>
  );
}

/** The link being made (reference 12's pending link), on the same curve. */
export function ConnectionLine({ fromX, fromY, toX, toY }: ConnectionLineComponentProps) {
  return <path className={styles.pending} d={referenceCurve(fromX, fromY, toX, toY).path} />;
}
