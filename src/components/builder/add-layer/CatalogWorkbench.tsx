"use client";

import { useContext } from "react";
import { DocumentEditorContext } from "../../document-editor-context";
import { StateBlock } from "../../ui/StateCard";
import { Button } from "../../ui/Button";
import { CopyIcon } from "../../ui/icons";
import { haltWords } from "../../document-states/halt-words";
import { useCopied } from "../../document-states/use-copied";
import { useUnsavedMap } from "../unsaved/marks";
import { useCallback, useId, useLayoutEffect, useRef, useState } from "react";
import dynamic from "next/dynamic";
import { formatCount, readApiFailure } from "../../api";
import type { CatalogListing } from "./use-catalog-tables";
import type { QueryResult } from "../../query-types";
import { ResultGrid } from "../../ResultGrid";
import { Spinner } from "../../Spinner";
import type { SqlEditorHandle } from "../../sql-editor-handle";
import {
  IDLE_PREVIEW,
  beginPreview,
  commitBlock,
  dismissFailure,
  impliedQuery,
  previewCurrency,
  previewRequest,
  settlePreview,
  type PreviewState,
} from "./catalog-state";
import { CatalogTableBrowser } from "./CatalogTableBrowser";
import { ErrorNote } from "../../ui/ErrorNote";
import styles from "./AddLayerCatalog.module.css";

/* CodeMirror loads lazily — shared with the dock and the workspace. */
const SqlEditor = dynamic(() => import("../../SqlEditor"), {
  ssr: false,
  loading: () => <div className={styles.cmLoading} />,
});

/** Where the map's card leads, once this window is closed. */
const LEAVE = { here: "reload the map", page: "ask for access again", back: "go back to Maps" };

interface Props {
  /** The shared browser's bundle — every table, spatial or not:
   * non-spatial ones are legitimate SQL references (spec decision 4),
   * and the scope narrows only what the browser offers, never what the
   * draft may name. */
  listing: CatalogListing;
  /** The map the layer belongs to: the preview runs in its SQL home, the
   * context the saved layer is read in, so what is saved is what ran. */
  mapId?: string;
  draft: string;
  onDraft: (sql: string) => void;
  mode: "add" | "edit";
  /** Edit mode: the saved SQL, for the dirty marker and commit arming. */
  savedSql?: string;
  busy: boolean;
  /** Inline create/update outcome — rejection or uncertainty, beside
   * the draft (spec decision 8). */
  error: string | null;
  /** Add mode: dismissing clears the create outcome. */
  onDismissError?: () => void;
  /** Edit mode: the failure is the save lane's, mirrored inline. The
   * mirror DOES announce — the rail's banner sits in the dialog's inert
   * background while the catalog is open, so this note is the only one
   * the accessibility tree can hear. It still
   * carries no dismiss: dismissal belongs to the lane. */
  errorMirrored?: boolean;
  onCommit: () => void;
}

/**
 * The workbench (refit): the shared table browser above the editor,
 * a result grid beside them. A table click writes the whole `SELECT *
 * FROM …` statement — replacing the draft, ruled intended — and never
 * runs anything; ⌘/Ctrl+Enter runs a read-only preview — never the
 * commit, which stays on the explicit Add/Update action (spec decision
 * 6). Preview responses are fenced by run order and judged current only
 * against the exact text that ran.
 *
 * An existing layer opens on its data: its stored query runs once, and
 * nothing typed after runs by itself. A run nobody waits for any more, since
 * a newer one began or the window closed, is broken off, and with the
 * request the server stops its query.
 */
export function CatalogWorkbench({
  listing,
  mapId,
  draft,
  onDraft,
  mode,
  savedSql,
  busy,
  error,
  onDismissError,
  errorMirrored = false,
  onCommit,
}: Props) {
  const editor = useContext(DocumentEditorContext);
  // The map can save nothing more, so neither can this window.
  const halt = editor?.sequence.halted ?? null, halted = halt !== null;
  const { saver } = useUnsavedMap();
  const why = halt && haltWords(halt, saver, "map");
  const { words: copyWords, copy } = useCopied("Copy SQL");
  const editorHandle = useRef<SqlEditorHandle | null>(null);
  // A click that lands before the lazy editor chunk arrives writes the
  // draft only; the debt (focus, caret at end) settles on editor mount
  // (the click contract must survive the gap).
  const pendingStatementRef = useRef<string | null>(null);
  const settlePendingStatement = useCallback(() => {
    const pending = pendingStatementRef.current;
    pendingStatementRef.current = null;
    if (pending !== null) editorHandle.current?.replaceAll(pending);
  }, []);
  const [preview, setPreview] = useState<PreviewState>(IDLE_PREVIEW);
  const previewRef = useRef(preview);
  previewRef.current = preview;
  const callRef = useRef<AbortController | null>(null);

  const runPreview = useCallback(
    (sqlText: string) => {
      const sql = sqlText.trim();
      if (sql === "") return;
      callRef.current?.abort();
      const { signal } = (callRef.current = new AbortController());
      const [begun, seq] = beginPreview(previewRef.current);
      setPreview(begun);
      void (async () => {
        try {
          const response = await fetch("/api/query", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify(previewRequest(sqlText, mapId)),
            signal,
          });
          const result = response.ok ? ((await response.json()) as QueryResult) : null;
          const failure = response.ok ? null : await readApiFailure(response);
          if (signal.aborted) return;
          setPreview((s) =>
            settlePreview(s, {
              seq,
              sql: sqlText,
              result,
              error: failure?.message ?? null,
              queryAtFault: failure?.queryAtFault,
              ms: result?.runtimeMs ?? null,
            }),
          );
        } catch (e) {
          if (signal.aborted) return;
          setPreview((s) =>
            settlePreview(s, {
              seq,
              sql: sqlText,
              result: null,
              error:
                e instanceof Error ? e.message : "The preview request failed.",
              ms: null,
            }),
          );
        }
      })();
    },
    [mapId],
  );
  // `savedSql` is what the window opened with, so this is one run an opening.
  // Before the first paint: the half never says that nothing was run.
  useLayoutEffect(() => {
    if (mode === "edit" && savedSql !== undefined) runPreview(savedSql);
    return () => callRef.current?.abort();
  }, [mode, savedSql, runPreview]);

  const dirty =
    mode === "edit" && savedSql !== undefined
      ? draft.trim() !== savedSql.trim()
      : draft.trim() !== "";
  const currency = previewCurrency(preview, draft);
  const settled = preview.settled;
  // A preview refusal that Add or Update met too is said once, beside the
  // draft, where the action's outcome stands.
  const previewError =
    settled?.error != null && settled.error !== error ? settled.error : null;
  const blockId = useId();
  const block = halted || busy ? null : commitBlock(preview, draft);

  return (
    <div className={styles.workbench}>
      <div className={styles.wbEditorCol}>
        <div className={styles.wbBrowser}>
          <CatalogTableBrowser
            listing={listing}
            selected={null}
            onPick={(t) => {
              // A click means "start from this table" (gate
              // ruling): the whole statement, replacing the draft. The
              // handle round-trips onChange; before the lazy editor
              // mounts, the draft carries the text and the focus debt
              // settles on mount.
              // As the map's SQL types it: the workbench previews there.
              const statement = impliedQuery(listing.typed ? listing.typed(t) : t.qualifiedName);
              if (editorHandle.current !== null) {
                editorHandle.current.replaceAll(statement);
              } else {
                pendingStatementRef.current = statement;
                onDraft(statement);
              }
            }}
          />
        </div>
        <div className={styles.cmHost}>
          <SqlEditor
            value={draft}
            editable={!busy}
            hint="To become a layer, a result needs a geometry column with points, lines or polygons."
            ariaLabel={mode === "edit" ? "Layer SQL query" : "New layer SQL"}
            onChange={onDraft}
            onRun={runPreview}
            handleRef={editorHandle}
            onReady={settlePendingStatement}
            wrap
          />
        </div>
        <div className={styles.runRow}>
          <button
            className={styles.ghostBtn}
            disabled={draft.trim() === ""}
            onClick={() => runPreview(draft)}
          >
            Run preview <kbd>⌘⏎</kbd>
          </button>
          <button
            className={styles.primaryBtn}
            disabled={busy || !dirty || halted || block !== null}
            aria-describedby={block === null ? undefined : blockId}
            onClick={onCommit}
          >
            {busy
              ? mode === "edit"
                ? "Updating…"
                : "Adding…"
              : mode === "edit"
                ? "Update layer"
                : "Add layer"}
          </button>
          {mode === "edit" && dirty && !busy && !halted && block === null && (
            <span className={styles.dirtyMark}>edited</span>
          )}
          {/* It stands from the start, so a reason that appears after a run is read out. */}
          <span id={blockId} className={styles.blockNote} role="status" data-commit-block>
            {block}
          </span>
        </div>
        {why ? (
          <StateBlock tone="amber" data-stale-source
            title={why.title}
            text={`So this query can’t be saved here. Copy it, close this window and ${LEAVE[why.way]}.`}
            actions={<Button onClick={() => void copy(draft)}><CopyIcon /> {copyWords}</Button>} />
        ) : error !== null && (
          <ErrorNote
            message={error}
            onDismiss={errorMirrored ? undefined : onDismissError}
          />
        )}
      </div>
      <div className={styles.wbResultsCol}>
        {/* One place that stands from the start, so that rows which come by
            themselves are heard as the wait for them was. */}
        <p className={preview.running ? styles.stateHint : styles.heard} role="status" data-preview-says>
          {preview.running ? (
            <>
              <Spinner /> Running preview…
            </>
          ) : settled?.result ? (
            `Preview ready: ${formatCount(settled.result.rowCount)} ${settled.result.rowCount === 1 ? "row" : "rows"}.`
          ) : null}
        </p>
        {preview.running ? null : settled === null || settled.dismissed ? (
          <p className={styles.nothingRun}>Run the preview to see the result here.</p>
        ) : settled.error !== null ? (
          previewError === null ? null : (
            <ErrorNote
              message={previewError}
              onDismiss={() => setPreview(dismissFailure)}
            />
          )
        ) : (
          <>
            {currency === "stale" && (
              <p className={styles.staleNote} role="status">
                Edited since this ran. The result below is no longer
                current.
              </p>
            )}
            {settled.result !== null && (
              <ResultGrid result={settled.result} fill maxRows={100} />
            )}
          </>
        )}
      </div>
    </div>
  );
}
