"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import type { TableFeaturesResult } from "@/lib/table-service";
import { isGeometryColumn } from "@/lib/geometry-column";
import type { LayerExportFormat } from "@/lib/export/layer-export";
import type { TableListing } from "../api";
import { formatBytes, formatCount, readApiError } from "../api";
import { FeaturePreviewMap } from "../map/FeaturePreviewMap";
import type { QueryResult } from "../query-types";
import { DIVERGED_COPY, resultIsMappable } from "../query-promote";
import { SaveResultAsDataset } from "../SaveResultAsDataset";
import { Button } from "../ui/Button";
import { ErrorNote } from "../ui/ErrorNote";
import { LayersIcon } from "../ui/icons";
import { Menu, MenuItem } from "../ui/Menu";
import { useStanding } from "../ui/use-standing";
import { IconDownload, IconMap, IconTable } from "../gallery-icons";
import { serverUnreachable } from "../failure-copy";
import { featureCountReadout } from "../feature-readout";
import { geometryKindWord } from "../geometry-class";
import { counted } from "@/lib/counted";
import { FailureNote, technicalDetail, type RunFailure } from "./FailureNote";
import { ResultMap } from "./ResultMap";
import { ResultTable } from "./ResultTable";
import { RunLine, RunningBlock, TooBigBlock } from "./ResultsBlock";
import type { SchemaEntry } from "./use-schema-inventory";
import styles from "./SqlConsole.module.css";

/**
 * The results area, with the bar re-set by a field round: whatever the console is looking at — a table's
 * preview, a query's result, a failure, or nothing yet — under a Table |
 * Map toggle, with the meta line, the truncation footer, and the keeping
 * actions that belong to what is shown. The bar is one row with the
 * actions pinned to its end; everything said *about* the result lands on
 * its own line under the bar, never beside the actions.
 */
export type ResultsTab = "table" | "map";

export interface QueryRun extends QueryResult {
  /** The exact SQL that produced this result. */
  sql: string;
  /** The execution's identity: a re-run of identical SQL is a new result
   * with its own save state and download note. */
  runId: number;
}

export type Shown =
  | { kind: "empty" }
  | {
      kind: "preview";
      table: TableListing;
      schema: SchemaEntry | undefined;
      hasResult: boolean;
    }
  | { kind: "result"; run: QueryRun }
  | { kind: "error"; failure: RunFailure; hasResult: boolean };

/** The query ran, and its result is more than the page can show. */
const tooBig = (shown: Shown) => shown.kind === "error" && shown.failure.code === "query_result_too_large";

/** How long a query runs before the empty area says so: a quick one does not
 * flash a sign. */
const QUIET_MS = 300;

interface Props {
  shown: Shown;
  /** The query that is running, by its number; null for none. */
  running: number | null;
  tab: ResultsTab;
  onTab: (tab: ResultsTab) => void;
  draft: string;
  onOpenAsSql: (table: TableListing) => void;
  /** A table whose columns failed to read can be retried from its preview
   * (the retry moved here with the unfold's retirement). */
  onRetrySchema: (name: string) => void;
  onBackToResult: () => void;
  onDismissError: () => void;
  /** Writes the name that was likely meant; absent when it cannot. */
  onUseName?: () => void;
  onAddToMap: (subject: { sql: string; name: string; label: string }) => void;
  /** The name to propose for a dataset with what this SQL gives. */
  proposeName: (sql: string) => string;
  onSaved: (name: string) => void;
  onDownload: (format: LayerExportFormat) => Promise<void>;
  /** On a phone the editor's bar and the lists are under other tabs: what
   * they say and do for a result has its place here, over the result. */
  phone?: { says: string; onCancel: () => void; onInsertName: (table: TableListing) => void; over: React.ReactNode };
}

function useTableFeatures(name: string | null) {
  const cache = useRef(new Map<string, TableFeaturesResult>());
  const [state, setState] = useState<
    { status: "pending" } | { status: "ready"; value: TableFeaturesResult } | { status: "failed"; error: string }
  >({ status: "pending" });
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!name) return;
    const hit = cache.current.get(name);
    if (hit) {
      setState({ status: "ready", value: hit });
      return;
    }
    let cancelled = false;
    setState({ status: "pending" });
    (async () => {
      try {
        let response: Response;
        try {
          response = await fetch(
            `/api/tables/${encodeURIComponent(name)}/features?sample=1`,
          );
        } catch {
          throw new Error(serverUnreachable("read the features"));
        }
        if (!response.ok) throw new Error(await readApiError(response));
        const body = (await response.json()) as TableFeaturesResult;
        cache.current.set(name, body);
        if (!cancelled) setState({ status: "ready", value: body });
      } catch (e) {
        if (!cancelled)
          setState({
            status: "failed",
            error: e instanceof Error ? e.message : serverUnreachable("read the features"),
          });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [name, attempt]);
  return { state, retry: () => setAttempt((n) => n + 1) };
}

function firstGeometryColumn(columns: readonly { name: string; type: string }[]): string | null {
  return columns.find((c) => isGeometryColumn(c.type))?.name ?? null;
}

export function ResultsPane(p: Props) {
  const { shown, running, tab, onTab } = p;
  const standing = useStanding(running !== null, QUIET_MS, String(running));
  // Nothing worth looking at is in view, so the area says what goes on.
  const waiting = standing && (shown.kind === "empty" || shown.kind === "error");
  // The preview reads the dataset by the name its reader types.
  const previewName = shown.kind === "preview" ? shown.table.qualifiedName : null;
  const features = useTableFeatures(previewName);
  // The file on its way, or why there is none, under the result it was asked
  // of: the next result's button and bar have nothing to do with it.
  const [download, setDownload] = useState<{ of: string; failed?: string } | null>(null);
  // The saved dataset's name, for this execution: the confirmation is a
  // note under the bar, gone with the result it stands under.
  const [savedAs, setSavedAs] = useState<string | null>(null);
  // A new thing shown clears the download note — adjusted during render
  // against the shown key, so there is no second pass to cascade.
  const shownKey = shown.kind === "result" ? `run:${shown.run.runId}` : shown.kind === "error" ? `failed:${shown.failure.runId}` : shown.kind;
  const [noteFor, setNoteFor] = useState(shownKey);
  if (noteFor !== shownKey) {
    setNoteFor(shownKey);
    if (download?.failed) setDownload(null);
    setSavedAs(null);
  }
  const ours = download?.of === shownKey ? download : null;
  const downloading = ours !== null && ours.failed === undefined;
  const startDownload = (format: LayerExportFormat) => {
    const settle = (failed?: string) =>
      setDownload((now) => (now?.of !== shownKey ? now : failed ? { of: shownKey, failed } : null));
    setDownload({ of: shownKey });
    void p.onDownload(format).then(
      () => settle(),
      (e: unknown) => settle(e instanceof Error ? e.message : "The download could not be prepared."),
    );
  };

  // What Map can show, and why not.
  let mapDisabledReason: string | null = null;
  if (shown.kind === "preview") {
    // Availability follows the geometry *column*: an empty or all-null
    // spatial table has one while its type is still unknown, and it earns
    // the honest empty map, not a "no geometry" refusal.
    if (shown.table.geometryColumn === null)
      mapDisabledReason = "This table has no geometry, so there is nothing to map.";
  } else if (shown.kind === "result") {
    if (!resultIsMappable(shown.run)) mapDisabledReason = "No geometry column in this result.";
  } else {
    mapDisabledReason = "Nothing to map yet.";
  }
  const effectiveTab: ResultsTab = mapDisabledReason ? "table" : tab;

  // The notes: one line under the bar, for whatever
  // is said about the result; nothing of it sits beside the actions.
  const notes: { text: React.ReactNode; role: "status" | "alert" }[] = [];
  if (shown.kind === "result") {
    if (!resultIsMappable(shown.run))
      notes.push({ text: <>No geometry column, so there is no map. Add one with <code>ST_Point(lon, lat)</code>.</>, role: "status" });
    else if (shown.run.sql !== p.draft.trim()) notes.push({ text: DIVERGED_COPY, role: "status" });
  }
  if (savedAs)
    notes.push({
      text: (
        <>
          Saved as <code>{savedAs}</code>.{" "}
          <Link href={`/tables/${encodeURIComponent(savedAs)}`}>open it</Link>
        </>
      ),
      role: "status",
    });
  if (ours?.failed) notes.push({ text: ours.failed, role: "alert" });
  if (shown.kind === "preview" && shown.table.geometryColumn === null)
    notes.push({ text: "This table has no geometry column, so there is no map.", role: "status" });

  const backToResult = (
    <button type="button" className={styles.linkBtn} onClick={p.onBackToResult}>
      Back to result
    </button>
  );
  /** Of the query that ran, whatever the editor holds by now. */
  const saveOf = ({ sql, runId }: { sql: string; runId: number }, variant: "primary" | "secondary") => (
    <SaveResultAsDataset
      key={runId}
      sql={sql}
      variant={variant}
      propose={() => p.proposeName(sql)}
      onSaved={(name) => {
        setSavedAs(name);
        p.onSaved(name);
      }}
    />
  );

  return (
    <section
      className={styles.resultsCard}
      aria-label="Results"
      data-busy={running !== null || undefined}
      data-waiting={waiting || undefined}
      data-mode={shown.kind === "preview" ? "preview" : undefined}
    >
      {p.phone && <RunLine running={standing} says={running === null ? p.phone.says : ""} onCancel={p.phone.onCancel} />}
      {p.phone?.over}
      <div className={styles.resBar} data-mode={shown.kind === "preview" ? "preview" : undefined}>
        {shown.kind === "preview" && (
          <span className={styles.lead}>
            {/* The mark: filled, with the table glyph,
                on a tinted bar — a preview reads as one at a glance. */}
            <span className={styles.leadChip}>
              <IconTable /> Preview
            </span>
            <b>{shown.table.qualifiedName}</b>
            <button type="button" className={styles.linkBtn} onClick={() => p.onOpenAsSql(shown.table)}>
              Open as SQL
            </button>
            {p.phone && (
              <button type="button" className={styles.linkBtn} onClick={() => p.phone?.onInsertName(shown.table)}>
                Insert name
              </button>
            )}
            {shown.hasResult && backToResult}
          </span>
        )}
        {shown.kind === "error" && tooBig(shown) && shown.hasResult && <span className={styles.lead}>{backToResult}</span>}
        <div className={styles.tabs} role="tablist" aria-label="Result view">
          <button
            type="button"
            role="tab"
            aria-selected={effectiveTab === "table"}
            data-on={effectiveTab === "table" || undefined}
            onClick={() => onTab("table")}
          >
            <IconTable /> Table
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={effectiveTab === "map"}
            data-on={effectiveTab === "map" || undefined}
            disabled={mapDisabledReason !== null}
            title={mapDisabledReason ?? undefined}
            onClick={() => onTab("map")}
          >
            <IconMap /> Map
          </button>
        </div>
        {shown.kind === "result" && (
          <div className={styles.resMeta}>
            <span>
              <b>{formatCount(shown.run.rowCount)}</b> {shown.run.rowCount === 1 ? "row" : "rows"}
            </span>
            <span>{counted(shown.run.columns.length, "column")}</span>
            <span>{shown.run.runtimeMs} ms</span>
          </div>
        )}
        {shown.kind === "preview" && (
          <div className={styles.resMeta}>
            <span>
              <b>{formatCount(shown.table.rowCount)}</b> {shown.table.rowCount === 1 ? "row" : "rows"}
            </span>
            {shown.schema?.status === "ready" && <span>{counted(shown.schema.schema.columns.length, "column")}</span>}
            <span>{formatBytes(shown.table.sizeBytes)}</span>
          </div>
        )}
        <span className={styles.spacer} />
        {shown.kind === "result" && (
          <div className={styles.resActs}>
            <Button
              variant="secondary"
              disabled={!resultIsMappable(shown.run)}
              onClick={() =>
                p.onAddToMap({ sql: shown.run.sql, name: "Query result", label: "This result" })
              }
            >
              <LayersIcon /> Add as map layer
            </Button>
            {/* Another result closes the menu: a format is picked for the
                result it was opened on. */}
            <Menu
              key={`download:${shown.run.runId}`}
              label="Download format"
              className={styles.menuHost}
              triggerAs={Button}
              busy={downloading}
              triggerProps={{ title: "Every row of this result, as a file" }}
              trigger={<><IconDownload /> {downloading ? "Preparing…" : "Download"}</>}
              menuClassName={styles.formats}
            >
              {(
                [
                  ["csv", "CSV", "Every column, geometry as WKT"],
                  ["geoparquet", "GeoParquet", "The format Dezfil stores data in"],
                  ["geojson", "GeoJSON", resultIsMappable(shown.run) ? "Features with the first geometry column" : "Needs a geometry column"],
                ] as const
              ).map(([format, label, note]) => (
                <MenuItem
                  key={format}
                  description={note}
                  disabled={format === "geojson" && !resultIsMappable(shown.run)}
                  onSelect={() => startDownload(format)}
                >
                  {label}
                </MenuItem>
              ))}
            </Menu>
            {saveOf(shown.run, "primary")}
          </div>
        )}
      </div>
      {notes.length > 0 && (
        <div className={styles.resNotes}>
          {notes.map((n, i) => (
            <span key={i} className={styles.why} role={n.role}>
              {n.text}
            </span>
          ))}
        </div>
      )}
      <div className={styles.resBody}>
        {waiting && <RunningBlock />}
        {/* What is there stays, out of sight: a cancelled query brings it back. */}
        {shown.kind === "empty" && (
          <div className={styles.resEmpty}>
            <div>
              <div className={styles.resEmptyBig}>Nothing to show yet</div>
              <div>
                {p.phone
                  ? "Pick a table in Sources, or run a query."
                  : "Click a table on the left to preview it, or write a query and press ⌘/Ctrl + Enter."}
              </div>
            </div>
          </div>
        )}
        {shown.kind === "error" && (tooBig(shown) ? (
          <TooBigBlock detail={technicalDetail(shown.failure)}>{saveOf({ sql: shown.failure.ran.sql, runId: shown.failure.runId }, "secondary")}</TooBigBlock>
        ) : (
          <div className={styles.errorWrap}>
            <FailureNote key={shown.failure.runId} failure={shown.failure} onUseName={p.onUseName} onDismiss={p.onDismissError} />
          </div>
        ))}
        {shown.kind === "result" && effectiveTab === "table" && (
          <ResultTable
            columns={shown.run.columns}
            rows={shown.run.preview}
            geometryColumn={firstGeometryColumn(shown.run.columns)}
            footer={
              shown.run.previewTruncated
                ? `Showing the first ${formatCount(shown.run.preview.length)} of ${formatCount(shown.run.rowCount)} rows. Save as dataset or Download to keep them all.`
                : null
            }
          />
        )}
        {shown.kind === "result" && effectiveTab === "map" && (
          <ResultMap
            columns={shown.run.columns}
            rows={shown.run.preview}
            geometryColumn={firstGeometryColumn(shown.run.columns)!}
            rowCount={shown.run.rowCount}
          />
        )}
        {shown.kind === "preview" && effectiveTab === "table" && (
          <>
            {shown.schema?.status === "ready" && (
              <ResultTable
                columns={shown.schema.schema.columns}
                rows={shown.schema.schema.preview}
                geometryColumn={shown.schema.schema.geometryColumn}
                footer={
                  shown.table.rowCount > shown.schema.schema.preview.length
                    ? `Showing the first ${formatCount(shown.schema.schema.preview.length)} of ${formatCount(shown.table.rowCount)} rows.`
                    : null
                }
                emptyText="This table has no rows."
              />
            )}
            {(!shown.schema || shown.schema.status === "pending") && (
              <div className={styles.resEmpty}>
                <div>Reading the table…</div>
              </div>
            )}
            {shown.schema?.status === "failed" && (
              <div className={styles.errorWrap}>
                <ErrorNote
                  message={shown.schema.error}
                  onRetry={() => p.onRetrySchema(shown.table.qualifiedName)}
                />
              </div>
            )}
          </>
        )}
        {shown.kind === "preview" && effectiveTab === "map" && (
          <div className={styles.mapHost}>
            <FeaturePreviewMap
              geojson={
                features.state.status === "ready" && features.state.value.ok
                  ? (features.state.value.geojson as GeoJSON.GeoJSON)
                  : null
              }
            >
              {features.state.status === "pending" && (
                <div className={styles.mapNotice}>Reading features…</div>
              )}
              {features.state.status === "failed" && (
                <div className={styles.mapNotice}>
                  <ErrorNote message={features.state.error} onRetry={features.retry} />
                </div>
              )}
              {features.state.status === "ready" && !features.state.value.ok && (
                <div className={styles.mapNotice}>{features.state.value.reason}</div>
              )}
              {features.state.status === "ready" && features.state.value.ok && (
                <div className={styles.mapReadout}>
                  <span>{featureCountReadout(features.state.value)}</span>
                  {features.state.value.geometryType && <span>{geometryKindWord(features.state.value.geometryType)}</span>}
                </div>
              )}
            </FeaturePreviewMap>
          </div>
        )}
      </div>
    </section>
  );
}
