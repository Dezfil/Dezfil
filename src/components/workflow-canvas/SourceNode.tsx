"use client";

import { Handle, Position, type NodeProps } from "@xyflow/react";
import { formatCount } from "../api";
import { geometryGlyphType } from "../geometry-class";
import { GeometryGlyph } from "../ui/operation-icons";
import type { SourceFlowNode } from "./to-flow";
import { OUT_HANDLE } from "./to-flow";
import { NAME_GAP, SQUARE, SQUARE_RIGHT } from "./tile-geometry";
import { UnsavedMark } from "../builder/UnsavedFields";
import styles from "./WorkflowCanvas.module.css";

/**
 * A source tile (reference 12's source form): the table's geometry-kind
 * icon on a plain tile, its name and its row count under it, or "missing"
 * with a dashed frame when the table does not exist; an output port on the
 * right. Sources are derived, never edited.
 */

export function SourceNode({ data, selected, dragging, isConnectable }: NodeProps<SourceFlowNode>) {
  const m = data.member;
  return (
    <div
      className={styles.member}
      data-node
      data-name={m.name}
      data-kind="source"
      data-missing={m.missing || undefined}
      data-loose={m.loose || undefined}
      data-lineage={m.lineageOnly || undefined}
      data-sel={selected || undefined}
      data-drag={dragging || undefined}
    >
      <span className={`${styles.tBox} ${styles.src}`} data-v="badge" style={{ left: SQUARE.x, top: SQUARE.y, width: SQUARE.w, height: SQUARE.h }}>
        <span className={styles.tIcon} data-kind={m.table?.geometryColumn ? "spatial" : "none"}>
          <GeometryGlyph geometryType={geometryGlyphType(m.table)} />
        </span>
      </span>
      <span className={styles.tLabel} style={{ top: SQUARE.y + SQUARE.h + NAME_GAP }}>
        <span className={styles.srcName}>{m.name}</span>
        <span className={`${styles.tOut} ${styles.tOutCount}`}>{m.missing ? "missing" : m.table ? `${formatCount(m.table.rowCount)} rows` : ""}</span>
        {data.unsavedPosition && <UnsavedMark>unsaved position</UnsavedMark>}
      </span>
      <Handle
        type="source"
        id={OUT_HANDLE}
        position={Position.Right}
        isConnectable={!m.missing && isConnectable}
        className={styles.port}
        data-out
        data-off={m.missing || undefined}
        style={{ right: SQUARE_RIGHT, top: SQUARE.y + SQUARE.h / 2 }}
        aria-label={`Output of ${m.name}`}
      />
    </div>
  );
}
