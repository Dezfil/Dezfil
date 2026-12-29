"use client";

import { useEffect, useRef, useState } from "react";
import { readOperations, type TableInspection } from "../api";
import { PostgisProvenance } from "../connections/PostgisProvenance";
import type { RecipeSummary } from "../builder/drawer/recipe-model";
import { GeometryProvenance } from "../GeometryProvenance";
import { InfoIcon } from "../ui/icons";
import { focusForNow } from "../ui/focus-for-now";
import { releaseLine, type ReleaseList } from "./overture-release";
import { copiedFrom, originLine, originState } from "./table-origin";
import { useRerun } from "./use-rerun";
import styles from "./TableOrigin.module.css";

type Tools = Awaited<ReturnType<typeof readOperations>>;

/** The tools by their names, asked for only where a table was made by one. */
function useTools(wanted: boolean): Tools | null {
  const [tools, setTools] = useState<Tools | null>(null);
  useEffect(() => {
    if (!wanted) return;
    let left = false;
    void readOperations().then((read) => { if (!left) setTools(read); }, () => {});
    return () => { left = true; };
  }, [wanted]);
  return tools;
}

/** Overture's releases, asked for only on the page of one's own Overture
 * table: each question may go on to Overture. */
function useReleases(wanted: boolean): ReleaseList | null {
  const [list, setList] = useState<ReleaseList | null>(null);
  useEffect(() => {
    if (!wanted) return;
    let left = false;
    void (async () => {
      try {
        const response = await fetch("/api/imports/overture/releases");
        if (!response.ok) return;
        const read = (await response.json()) as ReleaseList;
        if (!left) setList(read);
      } catch {
        // Not known, so nothing is said about it; Refresh still works.
      }
    })();
    return () => { left = true; };
  }, [wanted]);
  return list;
}

/** More letters than three lines hold on a phone. */
const LONG = 160;

/** Where a table comes from and, for one that something keeps, how it stands
 * to that, with the re-run for its owner. */
export function TableOrigin({ table, own, recipes, onSettled, onUpdate, onChangeGeometry, changing }: {
  table: TableInspection;
  own: boolean;
  /** Null while the workflows are read, or when they could not be: then
   * nothing is said about what keeps the table. */
  recipes: RecipeSummary[] | null;
  /** A run may have replaced the table. */
  onSettled: () => void;
  /** Refresh an Overture table to this release. */
  onUpdate: (release: string) => void;
  onChangeGeometry?: () => void;
  /** Set geometry is opening from this line. */
  changing: boolean;
}) {
  const tools = useTools(table.source === "operation");
  const { running, failure, start } = useRerun({ recipes, tableId: table.id, onSettled });
  const state = originState(table, { own, recipes, running, failure, tools });
  const release = releaseLine(table.sourceParams?.release, useReleases(own && table.source === "overture"));
  const line = useRef<HTMLParagraphElement>(null);
  const from = originLine(table, { own, inputs: table.inputs, tools });
  return (
    <div className={styles.origin} data-table-origin="">
      <p className={styles.line}>
        {own && copiedFrom(table) ? (
          <PostgisProvenance table={table} />
        ) : from.length > LONG ? (
          <span className={styles.long} tabIndex={0} data-hint={from} data-hint-always="">{from}</span>
        ) : (
          from
        )}
        <GeometryProvenance record={table.geometryRecord} onChange={onChangeGeometry} busy={changing} />
      </p>
      {release && (
        <p className={styles.state} data-run-state={release.update ? "newer" : "latest"}>
          <span role="status">{release.text}</span>
          {release.update && (
            <button type="button" className={styles.act} onClick={() => onUpdate(release.update!)}>
              Update to it
            </button>
          )}
        </p>
      )}
      {state && (
        <p ref={line} className={styles.state} data-run-state={state.kind}>
          {state.kind === "unkept" && <InfoIcon />}
          <span role="status">{state.text}</span>
          {state.rerun && (
            <button
              type="button"
              className={styles.act}
              onClick={() => {
                start();
                // The button goes while it runs; the line says how it goes.
                if (line.current) focusForNow(line.current);
              }}
              data-detail-rerun
            >
              Re-run
            </button>
          )}
        </p>
      )}
    </div>
  );
}
