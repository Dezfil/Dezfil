"use client";

import type { ReactNode } from "react";
import { noun } from "@/lib/counted";
import {
  formatBytes,
  formatCompactCount,
  formatCount,
  type TableListing,
} from "./api";
import { CardDelete } from "./CardDelete";
import { ExportMenu } from "./ExportMenu";
import {
  DataMotif,
  geometryFamilies,
  IconAddToMap,
  IconFolderPlus,
  IconSql,
} from "./gallery-icons";
import {
  CRS_ASSUMED,
  CrsChip,
  GeometryChip,
  geometryChipLabel,
  HEADER_SUSPECT_TITLE,
  HeaderChip,
  SourceChip,
} from "./table-chips";
import { useDataCardMode } from "./data-card-mode";
import { updatedAt } from "./data-folders";
import { datasetSqlName } from "./dataset-sql-name";
import { escapeBelongsToMenu } from "./menu-escape";
import { TableMapStrip } from "./TableMapStrip";
import { OwnerPill } from "./sharing/PeopleMarks";
import type { PersonLabel } from "./sharing/people";
import gallery from "./gallery.module.css";
import { formatRelativeTime } from "./when";
import styles from "./TablesScreen.module.css";

/**
 * The Data page's table card and table row with their quick actions,
 * extracted from the screen so a workflow folder's pane and nested rows
 * render the same components the page does. Behaviour-preserving: the
 * markup is the screen's own.
 */

export interface TableActionsProps {
  table: TableListing;
  onOpen: () => void;
  onQuery: () => void;
  onAddToMap: () => void;
  /** Filing: the add-to-project dialog over this
   * dataset — on loose and nested rows alike, never on a folder's. */
  onFile: () => void;
  /** The button that takes it out of a project, where this person may. */
  takeOut?: ReactNode;
  /** The delete asks first, in a dialog; it is handed the button pressed,
   * so focus can move on once the deleted item has gone. */
  onDelete: (opener: HTMLElement) => void;
}

export function TableActions({
  table: t,
  onQuery,
  onAddToMap,
  onFile,
  takeOut,
  onDelete,
  rowStyle,
  mine = true,
}: TableActionsProps & {
  rowStyle: string;
  /** False on someone else's dataset: filing and deleting stay theirs. */
  mine?: boolean;
}) {
  return (
    <span className={rowStyle}>
      {mine && (
        <button
          data-hint="Add to a project"
          aria-label={`Add to a project: ${t.name}`}
          onClick={(e) => {
            e.stopPropagation();
            onFile();
          }}
        >
          <IconFolderPlus />
        </button>
      )}
      {takeOut}
      <button
        data-hint="Query in SQL"
        aria-label={`Query ${t.name} in SQL`}
        onClick={(e) => {
          e.stopPropagation();
          onQuery();
        }}
      >
        <IconSql />
      </button>
      {t.geometryColumn && (
        <button
          data-hint="Add to a map"
          aria-label={`Add ${t.name} to a map`}
          onClick={(e) => {
            e.stopPropagation();
            onAddToMap();
          }}
        >
          <IconAddToMap />
        </button>
      )}
      <ExportMenu name={t.name} dataset={t} spatial={!!t.geometryColumn} />
      {mine && (
        <CardDelete label={`Delete ${t.name}`} hint="Delete this table and its data" onAsk={onDelete} />
      )}
    </span>
  );
}

/** A table's card in the grid: the strip's motif and reading, the name
 * and time, the chips, the quick actions on hover. For somebody who wants
 * small maps on their cards, the strip is one, and the reading is a line
 * under the name. */
export function TableCard({
  table: t,
  index,
  actions,
  owner = null,
}: {
  table: TableListing;
  /** Position in its grid, for the entrance stagger. */
  index: number;
  actions: TableActionsProps;
  /** Someone else's dataset: its owner, marked in the corner. */
  owner?: PersonLabel | null;
}) {
  const withMap = useDataCardMode() === "map";
  return (
    <article
      className={gallery.card}
      style={{ animationDelay: `${Math.min(index * 40, 320)}ms` }}
      data-table-card={t.name}
    >
      <div
        role="link"
        tabIndex={0}
        aria-label={`Open ${t.name}`}
        className={gallery.cardLink}
        onClick={actions.onOpen}
        onKeyDown={(e) => {
          if (e.key === "Enter") actions.onOpen();
        }}
      >
        {withMap ? (
          <TableMapStrip table={t} />
        ) : (
          <div className={gallery.strip} style={{ height: 92 }}>
            <DataMotif
              kinds={geometryFamilies(t.geometryType, t.geometryColumn)}
            />
            <span className={gallery.overlayData}>
              <b>{formatCompactCount(t.rowCount)}</b>{" "}
              <span className={gallery.cap}>
                {noun(t.rowCount, "row")} ·{" "}
                <span className={gallery.num}>{formatBytes(t.sizeBytes)}</span>
              </span>
            </span>
          </div>
        )}
        <div className={gallery.cardBody}>
          <div className={gallery.cardTop}>
            {/* The card name reads in the UI face with the rest of
                the card; under it, the name the SQL page opens the
                dataset by, in mono, one's own too. */}
            <span className={gallery.cardNames}>
              <span className={gallery.cardName}>{t.name}</span>
              <span className={gallery.cardSql} data-sql-name="">
                {datasetSqlName(t)}
              </span>
            </span>
            <span className={gallery.cardWhen}>
              {formatRelativeTime(updatedAt(t))}
            </span>
          </div>
          {withMap && (
            <p className={gallery.cardCount} data-card-count="">
              {`${formatCount(t.rowCount)} ${noun(t.rowCount, "row")} · ${formatBytes(t.sizeBytes)}`}
            </p>
          )}
          <div className={gallery.cardChips}>
            <SourceChip table={t} />
            <GeometryChip table={t} />
            <CrsChip table={t} />
            <HeaderChip table={t} />
          </div>
        </div>
      </div>
      {owner && <OwnerPill owner={owner} placement="corner" />}
      <TableActions {...actions} rowStyle={gallery.acts} mine={!owner} />
    </article>
  );
}

/** A table's row in the list view, with the same actions. */
export function TableRow({
  table: t,
  actions,
  nested,
  leading,
  className,
  onEscape,
  projectFact,
  owner = null,
}: {
  table: TableListing;
  actions: TableActionsProps;
  /** Inside an unfolded workflow folder. */
  nested?: boolean;
  /** Anything before the name in its cell (the folder's indent). */
  leading?: ReactNode;
  className?: string;
  /** Escape with focus on the row: an unfolded row closes its folder. */
  onEscape?: () => void;
  /** The Project column's fact: text, never a control. */
  projectFact?: { text: string; none: boolean; hint?: string };
  /** Someone else's dataset: its owner, marked after the name. */
  owner?: PersonLabel | null;
}) {
  // The kind as the chip says it: a word, No geometry included.
  const geometry = geometryChipLabel(t);
  return (
    <tr
      tabIndex={0}
      className={className}
      data-table-row={t.name}
      data-nested={nested || undefined}
      onClick={(e) => {
        if ((e.target as HTMLElement).closest("button")) return;
        actions.onOpen();
      }}
      onKeyDown={(e) => {
        if (e.key === "Enter" && !(e.target as HTMLElement).closest("button"))
          actions.onOpen();
        if (e.key === "Escape" && onEscape && !escapeBelongsToMenu(e)) {
          e.preventDefault();
          onEscape();
        }
      }}
    >
      <td className={styles.nameCell}>
        <span className={gallery.nameLine}>
          {leading}
          <span className={gallery.nameText} title={t.name}>{t.name}</span>
          {owner && <OwnerPill owner={owner} placement="inline" />}
        </span>
      </td>
      <td>
        <SourceChip table={t} />
      </td>
      <td className={gallery.geomCell}>
        {geometry}
        {t.crsAssumed && (
          <span
            className={gallery.warnNote}
            title="The file declared no CRS; WGS 84 was assumed"
          >
            {" "}
            · {CRS_ASSUMED}
          </span>
        )}
        {t.headerSuspect && (
          <span className={gallery.warnNote} title={HEADER_SUSPECT_TITLE}>
            {" "}
            · Header looks broken
          </span>
        )}
      </td>
      <td className={gallery.numCell}>{formatCount(t.rowCount)}</td>
      <td className={gallery.numCell}>{formatBytes(t.sizeBytes)}</td>
      {projectFact && (
        <td
          className={gallery.projCell}
          data-none={projectFact.none || undefined}
          data-hint={projectFact.hint}
          data-hint-always={projectFact.hint && ""}
        >
          {projectFact.hint ? (
            <span className={styles.projectName} role="img" aria-label={`${projectFact.text}. ${projectFact.hint}`}>{projectFact.text}</span>
          ) : (
            <span className={styles.projectName} title={projectFact.text || undefined}>{projectFact.text}</span>
          )}
        </td>
      )}
      <td className={gallery.numCell}>{formatRelativeTime(updatedAt(t))}</td>
      <td>
        <TableActions {...actions} rowStyle={gallery.rowActs} mine={!owner} />
      </td>
    </tr>
  );
}
