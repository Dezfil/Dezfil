"use client";

import { useState } from "react";
import { formatCount } from "../api";
import { GeometryIcon, geometryKind } from "../gallery-icons";
import { IconButton } from "../ui/IconButton";
import { CheckIcon, PlayIcon, XIcon } from "../ui/icons";
import { formatClock } from "../when";
import { SqlExcerpt } from "./SqlExcerpt";
import { counted } from "@/lib/counted";
import { failureWords } from "./failure-reason";
import {
  groupByDay,
  isLong,
  titleParts,
  type HistoryEntry,
} from "./sql-history";
import styles from "./SqlConsole.module.css";

/** A card's title: the tables the query reads, written as its SQL wrote
 * them, in the code face; the count of the rest, and "Query" where no
 * table was recognized, are the app's words in the reading face. */
function HistoryTitle({ entry }: { entry: HistoryEntry }) {
  const { names, rest } = titleParts(entry);
  if (names === null) return <span className={styles.cardTitle} data-plain="">Query</span>;
  return (
    <span className={styles.cardTitle}>
      {names}
      {rest === null ? null : <span className={styles.cardRest}>{rest}</span>}
    </span>
  );
}

/**
 * The History tab: cards newest first, grouped by day — a ran/failed
 * mark, the recognized tables as the title, the SQL as a clamped excerpt
 * with Show all, the time, rows and duration or why it failed; Load
 * (the card), Run again and Remove on hover and by keyboard; Clear
 * history at the foot, and after it Undo in the same place, for as long as
 * the page is open. The title's tables and the SQL are in the code
 * face, as the editor shows SQL.
 */
export function HistoryList({
  entries,
  geometryOf,
  onLoad,
  onRun,
  onRemove,
  onClear,
  cleared,
  onUndoClear,
}: {
  entries: readonly HistoryEntry[];
  geometryOf: (table: string) =>
    | { geometryType: string | null; geometryColumn: string | null }
    | undefined;
  onLoad: (sql: string) => void;
  onRun: (sql: string) => void;
  onRemove: (id: string) => void;
  onClear: () => void;
  /** How many queries the last Clear history took; 0 for none to put back. */
  cleared: number;
  onUndoClear: () => void;
}) {
  const [open, setOpen] = useState<Set<string>>(() => new Set());
  const undo = cleared > 0 && (
    <>
      Cleared {formatCount(cleared)} {cleared === 1 ? "query" : "queries"}.{" "}
      <button type="button" className={styles.linkBtn} onClick={onUndoClear}>
        Undo
      </button>
    </>
  );
  if (!entries.length) {
    return (
      <p className={styles.historyEmpty} role={undo ? "status" : undefined}>
        {undo || "Nothing run yet. Every run lands here, newest first."}
      </p>
    );
  }
  const toggle = (id: string) =>
    setOpen((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  return (
    <div className={styles.history}>
      {groupByDay(entries).map((group) => (
        <div key={group.label} className={styles.historyGroup}>
          <p className={styles.groupEyebrow}>{group.label}</p>
          {group.entries.map((h) => {
            const long = isLong(h.sql);
            const isOpen = open.has(h.id);
            const first = h.tables[0];
            const geometry = first ? geometryOf(first) : undefined;
            return (
              <div
                key={h.id}
                role="button"
                tabIndex={0}
                className={styles.card}
                data-history-card
                data-failed={!h.ok || undefined}
                data-open={isOpen || undefined}
                onClick={() => onLoad(h.sql)}
                onKeyDown={(e) => {
                  // The card's own key, never a nested action's.
                  if (e.target !== e.currentTarget) return;
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    onLoad(h.sql);
                  }
                }}
              >
                <div className={styles.cardTop}>
                  <span
                    className={styles.cardStatus}
                    aria-label={h.ok ? "ran" : "failed"}
                  >
                    {h.ok ? <CheckIcon /> : <XIcon />}
                  </span>
                  {geometry !== undefined && (
                    <span className={styles.rowGlyph} data-kind={geometryKind(geometry.geometryType, geometry.geometryColumn)}>
                      <GeometryIcon kind={geometryKind(geometry.geometryType, geometry.geometryColumn)} />
                    </span>
                  )}
                  <HistoryTitle entry={h} />
                  <span className={styles.cardWhen}>{formatClock(h.at)}</span>
                </div>
                <SqlExcerpt sql={h.sql.trim()} clamped={!isOpen} />
                <div className={styles.cardMeta}>
                  {h.ok ? (
                    <>
                      <span>{counted(h.rows, "row")}</span>
                      <span>{h.ms} ms</span>
                    </>
                  ) : (
                    <span className={styles.cardFailed}>{failureWords(h.code, h.why ?? null)}</span>
                  )}
                  {long && (
                    <button
                      type="button"
                      className={styles.linkBtn}
                      onClick={(e) => {
                        e.stopPropagation();
                        toggle(h.id);
                      }}
                    >
                      {isOpen ? "Show less" : "Show all"}
                    </button>
                  )}
                  <span className={styles.cardActs}>
                    <IconButton
                      className={styles.rowAct}
                      action="Run again"
                      icon={<PlayIcon />}
                      onClick={(e) => {
                        e.stopPropagation();
                        onRun(h.sql);
                      }}
                    />
                    <IconButton
                      className={styles.rowAct}
                      action="Remove from history"
                      icon={<XIcon />}
                      onClick={(e) => {
                        e.stopPropagation();
                        onRemove(h.id);
                      }}
                    />
                  </span>
                </div>
              </div>
            );
          })}
        </div>
      ))}
      <div className={styles.historyFoot}>
        {undo && <p className={styles.historyCleared} role="status">{undo}</p>}
        <button type="button" className={styles.ghostBtn} onClick={onClear}>
          Clear history
        </button>
      </div>
    </div>
  );
}
