"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Button } from "../ui/Button";
import { ColumnKind } from "../ui/ColumnKind";
import { CopyIcon } from "../ui/icons";
import { numberColumn } from "./number-column";
import { formatCell, fullValue } from "./result-format";
import styles from "./SqlConsole.module.css";

/** What the widest column shows whole. The rest is a click away. */
const FITS = 40;

/**
 * The console's result table: a sticky-header grid of the preview rows with
 * row numbers, a footer naming the cap and the total when the result is
 * cut, and a cell peek — click a cell to read the whole value and copy it.
 * A column of numbers stands on the right under its heading; one without
 * rows still has its headings, with a sentence below them. The builder's
 * shared grid stays untouched.
 */
export interface ResultColumn {
  name: string;
  type: string;
}

export function ResultTable({
  columns,
  rows,
  geometryColumn,
  plainKinds = false,
  footer,
  emptyText = "The query ran and returned zero rows.",
}: {
  columns: readonly ResultColumn[];
  rows: readonly Record<string, unknown>[];
  geometryColumn: string | null;
  /** The kinds of the columns in plain words: for a host that shows a
   * dataset. Beside a query one needs the database's own. */
  plainKinds?: boolean;
  /** The truncation footer's sentence, or null when nothing was cut. */
  footer: string | null;
  /** The zero-row sentence: the console's query wording unless the host
   * says otherwise (the results band shows a dataset, not a query). */
  emptyText?: string;
}) {
  const hostRef = useRef<HTMLDivElement>(null);
  const copyRef = useRef<HTMLButtonElement>(null);
  // The cell that opened the peek: focus returns to it when the peek closes.
  const openerRef = useRef<HTMLElement | null>(null);
  const [peek, setPeek] = useState<{
    value: string;
    left: number;
    top: number;
  } | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!peek) return;
    const close = (e: MouseEvent) => {
      const host = hostRef.current;
      if (!host) return;
      const target = e.target as Node;
      if (!(target instanceof HTMLElement)) return;
      if (target.closest(`.${styles.peek}`) || target.closest("td")) return;
      setPeek(null);
    };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [peek]);

  // The peek is operable by keyboard: Copy takes focus
  // when the peek opens; Escape on the peek closes it and returns focus to
  // the cell (handled on the peek itself, so a host's own Escape — the
  // canvas clears its selection on it — never sees the key).
  useEffect(() => {
    if (!peek) return;
    copyRef.current?.focus();
  }, [peek]);
  const closePeek = () => {
    setPeek(null);
    openerRef.current?.focus();
  };

  const openPeek = (cell: HTMLElement, value: unknown, type: string) => {
    const host = hostRef.current;
    if (!host) return;
    const hr = host.getBoundingClientRect();
    const tr = cell.getBoundingClientRect();
    openerRef.current = cell;
    setCopied(false);
    setPeek({
      value: fullValue(value, type),
      left: Math.max(0, Math.min(tr.left - hr.left, hr.width - 380)),
      top: tr.bottom - hr.top + 4,
    });
  };

  const numbers = useMemo(() => new Map(columns.map((c) => [c.name, numberColumn(c.type, rows.map((row) => row[c.name]))])), [columns, rows]);
  const cell = (column: ResultColumn, value: unknown) => {
    const plain = formatCell(value, column.type);
    const number = numbers.get(column.name);
    if (!number) return { ...plain, whole: plain.kind !== "geometry" && plain.text.length <= FITS };
    if (typeof value !== "number" && typeof value !== "string") return { ...plain, whole: true };
    const { text, cut } = number(value);
    return { text, kind: "number", whole: !cut && text.length <= FITS };
  };

  return (
    <div ref={hostRef} className={styles.tableHost}>
      <div className={styles.gridWrap} data-foot={footer ? "" : undefined}>
        <table className={styles.grid}>
          <thead>
            <tr>
              <th className={styles.rn} aria-label="Row" />
              {columns.map((c) => (
                <th key={c.name} data-geom={c.name === geometryColumn || undefined} data-number={numbers.get(c.name) ? "" : undefined}>
                  {c.name}
                  {plainKinds
                    ? <ColumnKind type={c.type} className={styles.thKind} />
                    : <span className={styles.thType}>{c.type}</span>}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row, i) => (
              <tr key={i}>
                <td className={styles.rn}>{i + 1}</td>
                {columns.map((c) => {
                  const f = cell(c, row[c.name]);
                  return (
                    <td
                      key={c.name}
                      data-kind={f.kind}
                      data-number={numbers.get(c.name) ? "" : undefined}
                      title={f.whole ? undefined : "Click to read the whole value"}
                      // A cell is reached and revealed by keyboard as by
                      // pointer: Enter or Space opens the
                      // peek, whose Copy is a button of its own.
                      tabIndex={0}
                      onClick={(e) => openPeek(e.currentTarget, row[c.name], c.type)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" || e.key === " ") {
                          e.preventDefault();
                          openPeek(e.currentTarget, row[c.name], c.type);
                        }
                      }}
                    >
                      {f.text.length > 120 ? f.text.slice(0, 120) + "…" : f.text}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
        {rows.length === 0 && <p className={styles.noRows}>{emptyText}</p>}
      </div>
      {footer && <div className={styles.gridFoot}>{footer}</div>}
      {peek && (
        <div
          className={styles.peek}
          style={{ left: peek.left, top: peek.top }}
          role="dialog"
          aria-label="Cell value"
          onKeyDown={(e) => {
            if (e.key !== "Escape") return;
            e.preventDefault();
            e.stopPropagation();
            closePeek();
          }}
        >
          <pre className={styles.peekValue}>{peek.value}</pre>
          <Button
            ref={copyRef}
            variant="secondary"
            onClick={() => {
              void navigator.clipboard?.writeText(peek.value).then(
                () => setCopied(true),
                () => setCopied(false),
              );
            }}
          >
            <CopyIcon /> {copied ? "Copied" : "Copy"}
          </Button>
        </div>
      )}
    </div>
  );
}
