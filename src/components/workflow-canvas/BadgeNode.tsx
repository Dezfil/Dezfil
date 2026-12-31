"use client";

import { Handle, Position, type NodeProps } from "@xyflow/react";
import { CheckIcon, LockIcon, PencilIcon, RerunIcon, WarnIcon } from "../ui/icons";
import { OperationGlyph } from "../ui/operation-icons";
import type { BadgeFlowNode } from "./to-flow";
import { SQL_HANDLE, OUT_HANDLE, disclosureId } from "./to-flow";
import { SQUARE, SQUARE_RIGHT, portTop } from "./tile-geometry";
import { TileWords } from "./TileWords";
import type { StateWord } from "./graph";
import { ownCopy } from "./whose-results";
import { useWorkflowFacts } from "./workflow-facts";
import { NotSavedMark } from "../ui/StateCard";
import styles from "./WorkflowCanvas.module.css";

/**
 * The Badge tile (reference 12): the operation's glyph on a tile in its
 * group's hue, the state as a corner badge, the operation's name and the
 * output's name under it; input ports on the left for a named-input node,
 * one silent side for the SQL node; the output port on the right. While a
 * run has not finished it, its progress stands in place of the output's name;
 * a result the reader cannot open says so under it. The disclosure, every
 * condition true of it and its last successful run, is its description in the
 * accessible tree; a pointer or the keyboard's focus shows it with the names
 * of its inputs (NodeHint.tsx). Ports say what they are and do nothing.
 */

/** What an unfinished step of a run says. In the queue it waits too. */
const PROGRESS: Partial<Record<StateWord, string>> = { running: "Running", queued: "Waiting", waiting: "Waiting" };

function Badge({ glyph }: { glyph: "spinner" | "warn" | "rerun" | "edit" | "check" | null }) {
  if (!glyph) return null;
  return (
    <span className={styles.tBadge} data-s={glyph} aria-hidden="true">
      {glyph === "spinner" ? <span className={styles.spin} /> : null}
      {glyph === "warn" ? <WarnIcon /> : null}
      {glyph === "rerun" ? <RerunIcon /> : null}
      {glyph === "edit" ? <PencilIcon /> : null}
      {glyph === "check" ? <CheckIcon /> : null}
    </span>
  );
}

export function BadgeNode({ data, selected, dragging, isConnectable }: NodeProps<BadgeFlowNode>) {
  const m = data.member;
  const ports = m.ports;
  const progress = PROGRESS[m.state.word];
  const hidden = !progress && m.step.conditions.includes("output_unavailable");
  const mine = ownCopy(m.step, useWorkflowFacts());
  return (
    <div
      className={styles.member}
      data-node
      data-name={m.outputName || undefined}
      data-kind="node"
      data-state={m.state.word}
      data-tone={m.state.tone}
      data-grp={m.group ?? undefined}
      data-sel={selected || undefined}
      data-drag={dragging || undefined}
    >
      <span className={styles.tBox} data-v="badge" style={{ left: SQUARE.x, top: SQUARE.y, width: SQUARE.w, height: SQUARE.h }}>
        <span className={styles.tIcon}>
          <OperationGlyph symbol={m.symbol} />
        </span>
        <Badge glyph={m.state.badge} />
        {m.state.word === "running" ? (
          <svg className={styles.ring} viewBox={`0 0 ${SQUARE.w + 3} ${SQUARE.h + 3}`} aria-hidden="true">
            <rect className={styles.ringTrack} x="1.6" y="1.6" width={SQUARE.w - 0.2} height={SQUARE.h - 0.2} rx="18.5" />
            <rect className={styles.ringComet} x="1.6" y="1.6" width={SQUARE.w - 0.2} height={SQUARE.h - 0.2} rx="18.5" pathLength={100} />
          </svg>
        ) : null}
      </span>
      <TileWords id={m.id} name={m.label} under={progress ?? m.outputName} marks={Number(hidden) + Number(!!data.unsaved)}>
        <b className={styles.tName}>{m.label}</b>
        {progress ? (
          <span className={styles.tOut} data-progress={m.state.word}>{progress}</span>
        ) : (
          <span className={`${styles.tOut} ${styles.tOutName}`}>{m.outputName}</span>
        )}
        {hidden && (
          <span className={styles.tLock} data-output-hidden>
            <LockIcon />
            {mine ? "Not in the project" : "Not available to you"}
          </span>
        )}
        {data.unsaved && <NotSavedMark className={styles.tMark} />}
      </TileWords>
      <span id={disclosureId(m.id)} hidden data-disclosure>
        {m.disclosure}
      </span>
      {m.sql ? (
        <Handle
          type="target"
          id={SQL_HANDLE}
          position={Position.Left}
          isConnectable={false}
          className={styles.sqlSide}
          style={{ left: SQUARE.x, top: SQUARE.y + SQUARE.h / 2 }}
          aria-label="Reads what its query names"
        />
      ) : (
        ports.map((p, i) => (
          <Handle
            key={p.name}
            type="target"
            id={p.name}
            position={Position.Left}
            isConnectable={isConnectable}
            className={styles.port}
            data-on={p.value !== null || undefined}
            style={{ left: SQUARE.x, top: portTop(i, ports.length) }}
            aria-label={p.value ? `${p.label}: ${p.value}` : `${p.label}: not set`}
          />
        ))
      )}
      <Handle
        type="source"
        id={OUT_HANDLE}
        position={Position.Right}
        isConnectable={isConnectable}
        className={styles.port}
        data-out
        style={{ right: SQUARE_RIGHT, top: SQUARE.y + SQUARE.h / 2 }}
        aria-label="Output"
      />
    </div>
  );
}
