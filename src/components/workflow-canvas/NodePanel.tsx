"use client";

import type { OperationDef } from "@/lib/operations/catalog";
import type { TableListing } from "../api";
import { IconButton } from "../ui/IconButton";
import { XIcon } from "../ui/icons";
import { OperationGlyph } from "../ui/operation-icons";
import type { CanvasGraph, NodeMember } from "./graph";
import { NodeForm } from "./NodeForm";
import { RunSection } from "./RunSection";
import styles from "./WorkflowCanvas.module.css";

/**
 * The node panel: the node's name, what there is to say and to set about it,
 * which scrolls, and its run buttons in a foot that stays in view.
 */
export function NodePanel({
  recipeId,
  member,
  graph,
  operations,
  tables,
  onClose,
  onRemove,
  lockReason = null,
}: {
  /** The workflow the node is in: its dry run binds where the run will. */
  recipeId: string;
  member: NodeMember;
  graph: CanvasGraph;
  operations: OperationDef[];
  tables: TableListing[];
  onClose: () => void;
  onRemove: (member: NodeMember) => void;
  /** The canvas lock's reason while locked: the definition reads, nothing edits. */
  lockReason?: string | null;
}) {
  const operation = operations.find((o) => o.id === member.step.operation) ?? null;
  return (
    <aside className={styles.inspector} aria-label={`${member.label}, node`} data-node-panel data-step-id={member.step.id}>
      <header className={styles.inspHead}>
        <span className={styles.inspTile} data-group={member.group ?? undefined}>
          <OperationGlyph symbol={member.symbol} />
        </span>
        <h3>{member.label}</h3>
        <IconButton action="Close panel" icon={<XIcon />} onClick={onClose} />
      </header>
      <div className={styles.inspBody}>
        <NodeForm
          recipeId={recipeId}
          member={member}
          operation={operation}
          graph={graph}
          operations={operations}
          tables={tables}
          onRemove={onRemove}
          lockReason={lockReason}
        />
      </div>
      <RunSection member={member} graph={graph} />
    </aside>
  );
}
