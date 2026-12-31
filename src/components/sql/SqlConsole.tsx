"use client";

import dynamic from "next/dynamic";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import type { LayerExportFormat } from "@/lib/export/layer-export";
import { readApiFailure, type ApiErrorBody, type TableListing } from "../api";
import { useSignedInSqlName } from "../sharing/signed-in";
import { AddDataDialog } from "../AddDataDialog";
import { AddToMapDialog } from "../AddToMapDialog";
import { Spinner } from "../Spinner";
import { useOpeningDefaults } from "../screen-defaults";
import type { SqlEditorHandle, TextRange } from "../sql-editor-handle";
import type { SqlPosition } from "../sql-editor-extensions";
import { ErrorNote } from "../ui/ErrorNote";
import { Tabs } from "../ui/Tabs";
import { DatabaseIcon, HistoryIcon, PlusIcon } from "../ui/icons";
import { focusTab, reopens, useConsolePart } from "./console-parts";
import { ConsolePanel } from "./ConsolePanel";
import { ConsoleTop } from "./ConsoleTop";
import { ConsoleTableBrowser } from "./ConsoleTableBrowser";
import { EditorBar } from "./EditorBar";
import type { RunFailure } from "./FailureNote";
import { HistoryList } from "./HistoryList";
import { ResultsPane, type QueryRun, type ResultsTab, type Shown } from "./ResultsPane";
import { documentPosition, locateNamed } from "./error-locate";
import { failureReason } from "./failure-reason";
import { missingTable, nameToUse, placeOf, ranIn, withTableName } from "./missing-table";
import { openNames } from "./placeholders";
import { isOwn, ReplacedLine, useReplacedQuery, type ReplacedQuery } from "./ReplacedQuery";
import { resultName } from "./result-name";
import { downloadResult } from "./sql-download";
import {
  applyAutomatic,
  isEdited,
  quotedReference,
  starterSql,
} from "./sql-draft";
import {
  addRun,
  removeRun,
  restoreRuns,
  validateHistory,
  type HistoryEntry,
} from "./sql-history";
import { referencedTables } from "../sql-editor-extensions";
import { SQL_KEYS, readStored, writeStored } from "./sql-storage";
import { useConsoleImports } from "./use-console-imports";
import { useSchemaInventory } from "./use-schema-inventory";
import { useTableListing } from "./use-table-listing";
import { useConsoleSplits } from "./use-console-splits";
import { SqlAssistantHost, useSqlAssistant } from "./SqlAssistantHost";
import { executedSnapshot, failedSnapshot, sqlAssistantContext, sqlFacts, type SqlExecutionSnapshot } from "./assistant-context";
import { insertProposal } from "./insert-rule";
import styles from "./SqlConsole.module.css";
import { usePhonePage } from "../phone/phone-page";
import { useHeaderReach } from "../shell/use-header-reach";
import { doorTable } from "../dataset-doors";

/* The shared editor, lazily loaded as every host loads it. */
const SqlEditor = dynamic(() => import("../SqlEditor"), {
  ssr: false,
  loading: () => <div className={styles.editorHost} />,
});

type PaneTab = "tables" | "history";
type View =
  | { kind: "empty" }
  | { kind: "preview" }
  | { kind: "result" }
  | { kind: "error"; failure: RunFailure };

const NAME_CHANGED = "Name changed. Run the query again.";

function newId(): string {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

/** Client-only: false on the server and during hydration's first pass,
 * true once mounted — the gate before anything remembered is read. */
const noop = () => () => {};
function useMounted(): boolean {
  return useSyncExternalStore(noop, () => true, () => false);
}

/**
 * The SQL console — one state owner for the draft and its automatic seed,
 * the selected table and its preview, the displayed execution, the
 * in-flight request, History and the remembered sizes. Hydration settles
 * before the Data Explorer door or any automatic action runs; every
 * execution carries an identity so a cancelled or superseded run can
 * neither replace the displayed result nor enter History.
 */
export function SqlConsole() {
  const mounted = useMounted();
  const listing = useTableListing();
  const tables = listing.state.status === "ready" ? listing.state.value : null;
  const refreshSources = listing.refresh;
  const inventory = useSchemaInventory(tables);
  const me = useSignedInSqlName();
  // What a run that ends is compared with: the list as it is by then.
  const sources = useRef({ tables, me });
  useEffect(() => {
    sources.current = { tables, me };
  }, [tables, me]);

  /* The assistant, and the remembered sizes under it ---- */
  const assistant = useSqlAssistant();
  const { paneWidth, editorHeight, hydrate: hydrateSizes, startDrag } = useConsoleSplits(assistant.docked);
  const [hydrated, setHydrated] = useState(false);

  /* ---- the editor opens at the instance's text size and line wrap, as
     the page handed them down when the console opened ---- */
  const opening = useOpeningDefaults();

  /* ---- the draft and its seed ---- */
  const [draft, setDraft] = useState("");
  const draftRef = useRef("");
  useEffect(() => {
    draftRef.current = draft;
  }, [draft]);
  const [lastSeed, setLastSeed] = useState<string | null>(null);
  const seedRef = useRef<string | null>(null);
  useEffect(() => {
    seedRef.current = lastSeed;
  }, [lastSeed]);
  const [restored, setRestored] = useState(false);
  /* The text in the editor, as one thing while it is edited: another one put
     in its place, or a cleared editor, gets another mark. */
  const [textMark, setTextMark] = useState(() => Symbol("text"));
  const anotherText = useCallback(() => setTextMark(Symbol("text")), []);
  const { replaced, replace: replaceQuery, forget: forgetReplaced, givenBack } = useReplacedQuery();
  const editorRef = useRef<SqlEditorHandle | null>(null);
  const pendingInserts = useRef<string[]>([]);
  /* A replacement asked for before the editor mounted (the Data Explorer
     door on a cold navigation, with the editor's chunk still loading): it
     waits for the editor rather than overwriting the state the editor
     will initialise from, so the remembered draft is in the editor's
     history and undo can bring it back. */
  const pendingReplace = useRef<{ text: string; seed: string | null; select?: TextRange } | null>(null);
  const settleInserts = useCallback(() => {
    const handle = editorRef.current;
    if (!handle) return;
    const replace = pendingReplace.current;
    if (replace) {
      pendingReplace.current = null;
      const old = { text: draftRef.current, seed: seedRef.current };
      if (replace.select) handle.replaceAllSelecting(replace.text, replace.select.from, replace.select.to);
      else replaceQuery(old, replace.text, () => handle.replaceAll(replace.text));
      draftRef.current = replace.text;
      anotherText();
      setLastSeed(replace.seed);
      setRestored(false);
    }
    for (const text of pendingInserts.current.splice(0)) handle.insertAtCursor(text);
  }, [anotherText, replaceQuery]);
  const [selection, setSelection] = useState("");

  /* ---- selection, view, results ---- */
  const [selected, setSelected] = useState<string | null>(null);
  const [view, setView] = useState<View>({ kind: "empty" });
  const [lastRun, setLastRun] = useState<QueryRun | null>(null);
  /** The last execution as the assistant hears it: the SQL that ran with
   * its own answer, taken at the run and never rebuilt. */
  const [lastExecution, setLastExecution] = useState<SqlExecutionSnapshot | null>(null);
  const [resultsTab, setResultsTab] = useState<ResultsTab>("table");
  const [errorAt, setErrorAt] = useState<SqlPosition | null>(null);
  const [status, setStatus] = useState<string>("");
  /** The query that is running, by its number. */
  const [running, setRunning] = useState<number | null>(null);
  const runId = useRef(0);
  const controller = useRef<AbortController | null>(null);

  /* ---- history ---- */
  const [history, setHistory] = useState<HistoryEntry[]>([]);
  /** What Clear history took, until it is put back or the page is left. */
  const [cleared, setCleared] = useState<HistoryEntry[]>([]);
  const [paneTab, setPaneTab] = useState<PaneTab>("tables");

  /* ---- on a phone one part has the whole screen. All three stay mounted
     here, so a part that is out of sight goes on as it was ---- */
  const phone = usePhonePage("whole") !== null;
  const { part, show: showPart, restore: restorePart } = useConsolePart(phone);
  // A phone has no assistant. One that was there as the window got narrow
  // stays, out of sight, for its answer to go on.
  const [withAssistant, setWithAssistant] = useState(false);
  if (mounted && !phone && !withAssistant) setWithAssistant(true);

  /** The names saved from here, for the list may not have them yet. */
  const savedNames = useRef<string[]>([]);

  /* ---- dialogs ---- */
  const [mapSubject, setMapSubject] = useState<{ sql: string; name: string; label: string } | null>(null);
  const searchRef = useRef<HTMLInputElement | null>(null);
  // The header card reaches this pane's right edge, following the pane
  // as it is dragged wider or narrower.
  const paneRef = useRef<HTMLElement>(null);
  useHeaderReach(() => paneRef.current);

  /* ---- hydration: the remembered state, once, client-only ---- */
  if (mounted && !hydrated) {
    setHydrated(true);
    const stored = readStored<unknown>(SQL_KEYS.draft, null);
    // The draft is stored with the automatic seed it came from (a string
    // alone is the pre-seed shape): a restored untouched seed stays
    // replaceable, so the Data Explorer door is idempotent on reload.
    const storedDraft =
      typeof stored === "string"
        ? { text: stored, seed: null }
        : stored && typeof stored === "object" && typeof (stored as { text?: unknown }).text === "string"
          ? {
              text: (stored as { text: string }).text,
              seed:
                typeof (stored as { seed?: unknown }).seed === "string"
                  ? (stored as { seed: string }).seed
                  : null,
            }
          : null;
    if (storedDraft && storedDraft.text.trim()) {
      setDraft(storedDraft.text);
      setLastSeed(storedDraft.seed);
      setRestored(true);
    }
    setHistory(validateHistory(readStored<unknown>(SQL_KEYS.history, [])));
    hydrateSizes();
    restorePart();
  }

  // The draft is remembered as it changes (debounced), never on the
  // server's pass.
  useEffect(() => {
    if (!hydrated) return;
    const t = setTimeout(
      () =>
        writeStored(
          SQL_KEYS.draft,
          draft.trim() ? { text: draft, seed: lastSeed } : null,
        ),
      250,
    );
    return () => clearTimeout(t);
  }, [draft, lastSeed, hydrated]);
  // Leaving — the route unmounting, or the page hiding — flushes what the
  // debounce may still be holding, so a keystroke followed by navigation
  // within the window is not the keystroke that gets lost.
  const hydratedRef = useRef(false);
  useEffect(() => {
    hydratedRef.current = hydrated;
  }, [hydrated]);
  useEffect(() => {
    const flush = () => {
      if (!hydratedRef.current) return;
      const text = draftRef.current;
      writeStored(SQL_KEYS.draft, text.trim() ? { text, seed: seedRef.current } : null);
    };
    window.addEventListener("pagehide", flush);
    return () => {
      window.removeEventListener("pagehide", flush);
      flush();
    };
  }, []);
  useEffect(() => {
    if (hydrated) writeStored(SQL_KEYS.history, history);
  }, [history, hydrated]);

  /* ---- execution ---- */
  const cancel = useCallback(() => {
    const c = controller.current;
    if (!c) return;
    c.abort();
    controller.current = null;
    runId.current += 1;
    setRunning(null);
    setStatus("Cancelled.");
  }, []);

  const execute = useCallback(
    async (
      sql: string,
      meta?: { selection?: boolean; doneMsg?: string; from?: number },
    ) => {
      const trimmed = sql.trim();
      if (!trimmed) return;
      showPart("results");
      // Where the sent text begins in the editor.
      const ran = ranIn(draftRef.current, trimmed, (meta?.from ?? 0) + sql.length - sql.trimStart().length);
      if (controller.current) cancel();
      const id = ++runId.current;
      const c = new AbortController();
      controller.current = c;
      setRunning(id);
      setErrorAt(null);
      setStatus("");
      const open = openNames(trimmed);
      if (open) {
        // Nothing to ask the server: it would call the name a syntax error.
        controller.current = null;
        setRunning(null);
        setView({ kind: "error", failure: { code: "invalid_request", message: "", ran, selection: meta?.selection ?? false, runId: id, missing: null, open: open.names } });
        const place = placeOf(draftRef.current, ran);
        setErrorAt(place === null ? null : documentPosition(draftRef.current, place, open.at));
        return;
      }
      const at = new Date().toISOString();
      const failed = (err: ApiErrorBody["error"]) => {
        const missing = missingTable(trimmed, err, sources.current.tables, sources.current.me);
        setView({ kind: "error", failure: { code: err.code, message: err.message, ran, selection: meta?.selection ?? false, runId: id, missing } });
        // The assistant hears every failure, paired with the SQL that met it:
        // the snapshot never keeps an earlier success under a newer failure.
        setLastExecution(failedSnapshot(trimmed, err.code, err.message));
        const inRun = missing?.at ?? err.position ?? locateNamed(trimmed, err.message);
        const place = placeOf(draftRef.current, ran);
        setErrorAt(inRun && place !== null ? documentPosition(draftRef.current, place, inRun) : null);
        // The list says the table is there and the server could not read it:
        // the list may be the older of the two.
        if (missing?.is === "unread") refreshSources();
      };
      try {
        const response = await fetch("/api/query", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ sql: trimmed, geometry: "geojson" }),
          signal: c.signal,
        });
        const body = response.ok ? (await response.json()) as QueryRun : await readApiFailure(response);
        if (id !== runId.current) return;
        const tables = referencedTables(trimmed, Object.keys(inventory.completion.tables));
        if (!response.ok) {
          const err = body as ApiErrorBody["error"];
          failed(err);
          // Without this mark the table is there and its file is not readable.
          const why = err.queryAtFault ? failureReason(err.code, err.message) : null;
          setHistory((h) =>
            addRun(h, { id: newId(), sql: trimmed, at, ok: false, rows: 0, ms: 0, code: err.code, ...(why && { why }), tables }),
          );
        } else {
          const run = { ...(body as QueryRun), sql: trimmed, runId: id };
          setLastRun(run);
          setLastExecution(executedSnapshot(trimmed, run));
          setView({ kind: "result" });
          setHistory((h) =>
            addRun(h, { id: newId(), sql: trimmed, at, ok: true, rows: run.rowCount, ms: run.runtimeMs, code: null, tables }),
          );
          setStatus(meta?.doneMsg ?? (meta?.selection ? "Ran the selection only." : ""));
        }
      } catch {
        if (c.signal.aborted || id !== runId.current) return;
        failed({ code: "internal", message: "Could not reach the server." });
      } finally {
        if (id === runId.current) {
          setRunning(null);
          controller.current = null;
        }
      }
    },
    [cancel, inventory.completion.tables, refreshSources, showPart],
  );

  /* ---- the snippets' writes, under the ownership rule (Open as SQL
     left the rule behind): in place of an empty or untouched query, and
     else below it and selected, so that Run runs the snippet alone ---- */
  const writeSnippet = useCallback(
    (statement: string) => {
      // A replacement that still waits for the editor is the text it will hold.
      const waiting = pendingReplace.current;
      const w = applyAutomatic(waiting?.text ?? draftRef.current, waiting ? waiting.seed : lastSeed, statement);
      const seed = w.replaced ? statement : waiting ? waiting.seed : lastSeed;
      const select = w.replaced ? undefined : { from: w.from, to: w.to };
      const editor = editorRef.current;
      if (!editor) {
        pendingReplace.current = { text: w.text, seed, select };
        return;
      }
      // Through the editor, so that one undo takes it out.
      if (select) editor.replaceAllSelecting(w.text, select.from, select.to);
      else replaceQuery({ text: draftRef.current, seed: lastSeed }, w.text, () => editor.replaceAll(w.text));
      draftRef.current = w.text;
      if (w.replaced) anotherText();
      setLastSeed(seed);
      setRestored(false);
    },
    [lastSeed, anotherText, replaceQuery],
  );

  /* An explicit replacement of the draft — Open as SQL, the door, a
     History card: through the editor's handle, so it is
     one undoable change and Mod-Z brings the old draft back; before the
     editor is mounted it is queued for the editor's ready signal. */
  const replaceDraft = useCallback((text: string, seed: string | null) => {
    const editor = editorRef.current;
    if (!editor) {
      pendingReplace.current = { text, seed };
      return;
    }
    replaceQuery({ text: draftRef.current, seed: seedRef.current }, text, () => editor.replaceAll(text));
    draftRef.current = text;
    anotherText();
    setLastSeed(seed);
    setRestored(false);
  }, [anotherText, replaceQuery]);

  const clearDraft = useCallback(() => {
    replaceDraft("", null);
    setErrorAt(null);
    setStatus("");
    writeStored(SQL_KEYS.draft, null);
  }, [replaceDraft]);

  /* The query that was replaced, back in the editor. */
  const undoReplaced = (old: ReplacedQuery) => {
    replaceDraft(old.text, old.seed);
    givenBack();
    setErrorAt(null);
    showPart("query");
    // The button goes with its line, and the focus must not.
    focusTab("query");
  };

  /* Use that name: the likely one goes into the query that ran, where that
     still stands in the editor, as one step that can be undone. Nothing
     runs. */
  const failure = view.kind === "error" ? view.failure : null;
  const place = failure?.missing && nameToUse(failure.missing) !== null ? placeOf(draft, failure.ran) : null;
  const useThatName = () => {
    const name = failure?.missing ? nameToUse(failure.missing) : null;
    if (!failure?.missing || name === null || place === null || !editorRef.current) return;
    const mended = withTableName(failure.ran.sql, failure.missing.key, name);
    if (!mended) return;
    const text = draft.slice(0, place) + mended.text + draft.slice(place + failure.ran.sql.length);
    const changed = { from: place + mended.from, to: place + mended.to };
    // A selection that ran alone is selected again, so that it runs alone
    // again. Otherwise the caret stands behind the name.
    const select = failure.selection ? { from: place, to: place + mended.text.length } : { from: changed.to, to: changed.to };
    editorRef.current.replaceAllMarking(text, changed, select);
    draftRef.current = text;
    setErrorAt(null);
    setView(lastRun ? { kind: "result" } : { kind: "empty" });
    setStatus(NAME_CHANGED);
    showPart("query");
  };

  /* Open as SQL: afterwards the editor holds exactly the statement that
     ran, and nothing else. */
  const openAsSql = useCallback(
    (t: TableListing, opts?: { door?: boolean }) => {
      setSelected(t.qualifiedName);
      // The SQL names the dataset as its reader types it, so someone else's
      // `roads` opens as theirs.
      const stmt = starterSql(t.qualifiedName);
      replaceDraft(stmt, stmt);
      // The door's sentence rides the run's completion, so the run's own
      // settling cannot overwrite it.
      const doneMsg = opts?.door ? `Opened from Data: ${t.qualifiedName}.` : "";
      void execute(stmt, { doneMsg, from: 0 });
    },
    [replaceDraft, execute],
  );

  const insertTable = useCallback((t: TableListing) => {
    const text = quotedReference(t.qualifiedName);
    if (editorRef.current) editorRef.current.insertAtCursor(text);
    else pendingInserts.current.push(text);
    showPart("query");
  }, [showPart]);

  /* The assistant's Insert into editor: one
     undoable editor write, replacing an unchanged draft or appending the
     proposal selected under a changed one; it executes nothing. */
  const insertFromAssistant = useCallback((sql: string, originDraft: string) => {
    const write = insertProposal(draftRef.current, originDraft, sql);
    pendingReplace.current = null;
    if (editorRef.current) editorRef.current.replaceAllSelecting(write.text, write.from, write.to);
    else pendingReplace.current = { text: write.text, seed: null };
    draftRef.current = write.text;
    if (write.outcome === "replaced") anotherText();
    setLastSeed(null);
    setRestored(false);
    return write.outcome;
  }, [anotherText]);

  /* Activation selects and previews: no unfold, and a
     second activation changes nothing. */
  const activate = useCallback((t: TableListing) => {
    setSelected(t.qualifiedName);
    setView({ kind: "preview" });
    setErrorAt(null);
    showPart("results");
  }, [showPart]);

  /* ---- the Data Explorer door, once the listing is here ---- */
  const doorDone = useRef(false);
  const openAsSqlRef = useRef(openAsSql);
  useEffect(() => {
    openAsSqlRef.current = openAsSql;
  }, [openAsSql]);
  useEffect(() => {
    if (!hydrated || !tables || doorDone.current) return;
    const t = doorTable(tables, new URLSearchParams(window.location.search).get("table"));
    doorDone.current = true;
    if (!t) return;
    // The page is loaded again: by hand, or by a phone that dropped it while
    // it was out of sight. The table was opened then, and what was typed
    // since stays.
    if (reopens(t.qualifiedName) && isOwn(draftRef.current, seedRef.current)) return;
    // Deferred a tick: the door is an action, not a render adjustment, and
    // it runs against the callbacks current once the listing has landed.
    const timer = setTimeout(() => openAsSqlRef.current(t, { door: true }), 0);
    return () => clearTimeout(timer);
  }, [hydrated, tables]);

  /* ---- keyboard: ⌘K focuses the table search ---- */
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setPaneTab("tables");
        showPart("sources");
        setTimeout(() => searchRef.current?.focus(), 0);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [showPart]);

  /* ---- add data (the existing dialog), refresh on completion ---- */
  const imports = useConsoleImports({ refresh: listing.refresh, invalidate: inventory.invalidate });

  /* ---- what the results area shows ---- */
  const selectedTable = useMemo(
    () => (tables && selected ? tables.find((t) => t.qualifiedName === selected) ?? null : null),
    [tables, selected],
  );
  const shown: Shown = useMemo(() => {
    if (view.kind === "preview" && selectedTable) {
      return { kind: "preview", table: selectedTable, schema: inventory.get(selectedTable.qualifiedName), hasResult: lastRun !== null };
    }
    if (view.kind === "result" && lastRun) return { kind: "result", run: lastRun };
    if (view.kind === "error") return { kind: "error", failure: view.failure, hasResult: lastRun !== null };
    return { kind: "empty" };
  }, [view, selectedTable, inventory, lastRun]);

  const edited = isEdited(draft, lastSeed);
  const geometryOf = useCallback(
    (name: string) => {
      const table = tables?.find((candidate) => candidate.qualifiedName === name);
      return table
        ? {
            geometryType: table.geometryType,
            geometryColumn: table.geometryColumn,
          }
        : undefined;
    },
    [tables],
  );
  const selectedGeometry = selectedTable
    ? (() => {
        const e = inventory.get(selectedTable.qualifiedName);
        return e?.status === "ready" ? e.schema.geometryColumn : selectedTable.geometryColumn;
      })()
    : null;

  const cssVars = {
    "--sql-pane": `${paneWidth}px`,
    "--sql-editor": `${editorHeight}px`,
    "--sql-assistant": `${assistant.offset}px`,
  } as React.CSSProperties;

  return (
    <div className={styles.console} style={cssVars} data-sql-console="" data-assistant-docked={assistant.docked || undefined}>
      {phone && (
        <ConsoleTop
          part={part}
          onPart={showPart}
          tables={tables?.length ?? null}
          rows={shown.kind === "result" ? shown.run.rowCount : null}
          running={running !== null}
        />
      )}
      {(withAssistant || !phone) && (
        <div className={styles.assistantHost} hidden={phone} inert={phone}>
          <SqlAssistantHost
            assistant={assistant}
            context={sqlAssistantContext(draft, selection, lastExecution)}
            facts={sqlFacts(draft, edited, lastExecution, textMark)}
            onInsert={insertFromAssistant}
            // A resolved run that declared writes re-reads the tables: a builder action parked under
            // its full policy may have added or deleted one.
            onMutate={listing.refresh}
          />
        </div>
      )}
      <ConsolePanel of="sources" open={part} phone={phone}>
        <aside ref={paneRef} className={styles.pane} aria-label="Sources and history">
          <Tabs
            group="sql-pane"
            label="Sources and history"
            className={styles.paneTabs}
            fill
            value={paneTab}
            onChange={setPaneTab}
            tabs={[
              {
                value: "tables" as const,
                name: "Sources",
                label: (
                  <>
                    <DatabaseIcon />
                    Sources
                    {tables && <span className={styles.tabCount}>{tables.length}</span>}
                  </>
                ),
              },
              {
                value: "history" as const,
                name: "History",
                label: (
                  <>
                    <HistoryIcon />
                    History
                    <span className={styles.tabCount}>{history.length}</span>
                  </>
                ),
              },
            ]}
          />
          <div className={styles.paneBody}>
            {paneTab === "tables" && (
              <>
                {listing.state.status === "pending" && (
                  <div className={styles.browserState}>
                    <span className={styles.status}>
                      <Spinner /> Reading your tables…
                    </span>
                  </div>
                )}
                {listing.state.status === "failed" && (
                  <div className={styles.browserState}>
                    <ErrorNote message={listing.state.error} onRetry={listing.retry} />
                  </div>
                )}
                {listing.state.status === "ready" && listing.state.value.length === 0 && (
                  <p className={styles.browserEmpty}>
                    No tables yet. Add data below to query.
                  </p>
                )}
                {tables && tables.length > 0 && (
                  <ConsoleTableBrowser
                    tables={tables}
                    columnsOf={inventory.columnsOf}
                    selected={selected}
                    onActivate={activate}
                    onOpenAsSql={openAsSql}
                    onInsertTable={insertTable}
                    progress={inventory.progress}
                    searchRef={searchRef}
                  />
                )}
              </>
            )}
            {paneTab === "history" && (
              <HistoryList
                entries={history}
                geometryOf={geometryOf}
                onLoad={(sql) => {
                  replaceDraft(sql, null);
                  setStatus("");
                  showPart("query");
                }}
                onRun={(sql) => {
                  replaceDraft(sql, null);
                  void execute(sql);
                }}
                onRemove={(id) => setHistory((h) => removeRun(h, id))}
                onClear={() => {
                  setCleared(history);
                  setHistory([]);
                }}
                cleared={cleared.length}
                onUndoClear={() => {
                  setHistory((since) => restoreRuns(since, cleared));
                  setCleared([]);
                }}
              />
            )}
          </div>
          <div className={styles.paneFoot}>
            <button
              type="button"
              className={styles.addData}
              onClick={imports.begin}
              title="Upload a file or import from a source"
            >
              <PlusIcon /> Add data
            </button>
            {imports.note === null ? null : imports.note.tone === "ok" ? (
              <p className={styles.footNote} role="status">
                {imports.note.text}
              </p>
            ) : (
              <ErrorNote className={styles.footWarn} tone={imports.note.tone} message={imports.note.text} onDismiss={imports.dismissNote} />
            )}
          </div>
        </aside>
      </ConsolePanel>

      {!phone && (
        <div
          className={styles.vsplit}
          role="separator"
          aria-orientation="vertical"
          aria-label="Resize the tables pane"
          title="Drag to resize"
          onMouseDown={(e) => startDrag("x", e)}
        />
      )}

      <div className={styles.work}>
        <ConsolePanel of="query" open={part} phone={phone}>
          <section className={styles.editorCard} aria-label="Editor">
            <div className={styles.editorHost}>
              <SqlEditor
                value={draft}
                editable
                hint="SELECT * FROM your_table LIMIT 100;"
                ariaLabel="SQL editor"
                handleRef={editorRef}
                onReady={settleInserts}
                onChange={(text) => {
                  setDraft(text);
                  setRestored(false);
                  forgetReplaced();
                  setStatus((said) => (said === NAME_CHANGED ? "" : said));
                }}
                onRun={(text, meta) =>
                  void execute(text, { selection: meta?.selection, from: meta?.from ?? 0 })
                }
                completion={inventory.completion}
                runSelection
                errorAt={errorAt}
                onSelectionChange={setSelection}
                // A phone zooms the page in on a field with smaller text, and
                // what stood over its keyboard is then under it.
                textSize={phone ? 16 : Number(opening["sqlConsole.textSize"])}
                // The page's width is a phone's: a long line would be read by
                // pushing it from side to side.
                wrap={phone || opening["sqlConsole.lineWrap"]}
              />
            </div>
            {phone && <ReplacedLine replaced={replaced} onUndo={undoReplaced} />}
            <EditorBar
              snippets={{ table: selected, geometryColumn: selectedGeometry }}
              onSnippet={(sql) => {
                writeSnippet(sql);
                setStatus("");
              }}
              onClear={clearDraft}
              says={[status, restored ? "Restored your last draft." : ""].filter(Boolean).join(" ")}
              edited={edited}
              running={running !== null}
              selecting={selection.trim() !== ""}
              onCancel={cancel}
              onRun={() => {
                const range = editorRef.current?.getSelectionRange() ?? null;
                const sel = range ? draft.slice(range.from, range.to) : "";
                void execute(sel.trim() ? sel : draft, {
                  selection: !!sel.trim(),
                  from: sel.trim() && range ? range.from : 0,
                });
              }}
            />
          </section>
        </ConsolePanel>

        {!phone && (
          <div
            className={styles.hsplit}
            role="separator"
            aria-orientation="horizontal"
            aria-label="Resize the editor"
            title="Drag to resize"
            onMouseDown={(e) => startDrag("y", e)}
          />
        )}

        <ConsolePanel of="results" open={part} phone={phone}>
          <ResultsPane
            shown={shown}
            running={running}
            tab={resultsTab}
            onTab={setResultsTab}
            draft={draft}
            onOpenAsSql={openAsSql}
            onRetrySchema={inventory.invalidate}
            phone={phone ? {
              says: status,
              // The button goes with the run, and the focus must not.
              onCancel: () => { cancel(); focusTab("results"); },
              onInsertName: insertTable,
              over: <ReplacedLine replaced={replaced} onUndo={undoReplaced} />,
            } : undefined}
            onBackToResult={() => setView({ kind: "result" })}
            onDismissError={() => setView(lastRun ? { kind: "result" } : { kind: "empty" })}
            onUseName={place === null ? undefined : useThatName}
            onAddToMap={setMapSubject}
            proposeName={(sql) => resultName(sql, tables ?? [], me, savedNames.current)}
            onSaved={(name) => {
              savedNames.current.push(name);
              listing.refresh();
              inventory.invalidate(name);
            }}
            onDownload={(format: LayerExportFormat) =>
              lastRun ? downloadResult(lastRun.sql, format, "query_result") : Promise.resolve()
            }
          />
        </ConsolePanel>
      </div>

      <AddToMapDialog
        key={mapSubject ? mapSubject.sql : "closed"}
        subject={mapSubject}
        onClose={() => setMapSubject(null)}
      />
      <AddDataDialog {...imports.dialog} />
    </div>
  );
}
