"use client";
import type { OperationDef } from "@/lib/operations/catalog";
import { DocumentGone } from "./document-states/use-later-version";
import { useLaterWorkflow, useWorkflowWaits } from "./workflow-canvas/use-later-workflow";
import { readWorkflowPage, type PageRead } from "./workflow-canvas/workflow-read";
import { CanvasRecoveryContext, withWorkflowRecovery, type WorkflowRecoveryProps } from "./workflow-canvas/WorkflowRecovery";
import { useRecipeRefresh } from "./workflow-canvas/use-recipe-refresh";
import { useWorkflowEditorPort } from "./workflow-canvas/use-workflow-editor-port";
import { WorkflowDocument } from "./workflow-canvas/workflow-document";
import { DocumentEditorContext } from "./document-editor-context";

import dynamic from "next/dynamic";
import {
  useCallback,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  useEffect,
  useLayoutEffect,
} from "react";
import { createPortal } from "react-dom";
import { readTables } from "./api";
import { useOpenSaves } from "./auth/open-saves";
import { AddDataDialog } from "./AddDataDialog";
import { NAME_LIMIT } from "./name-limit";
import { PlaceName } from "./PlaceName";
import { usePlaceEdit } from "./use-place-edit";
import { AsyncState, useAsync } from "./ui/AsyncState";
import type { HistoryChrome } from "./workflow-canvas/WorkflowCanvas";
import { useUploadQueue } from "./use-upload-queue";
import { canvasGraph, type NodeMember } from "./workflow-canvas/graph";
import { importedInHome } from "./workflow-canvas/home-names";
import { useSignedInSqlName } from "./sharing/signed-in";
import type { LayoutRead } from "./workflow-canvas/placement";
import { useSaveWords } from "./workflow-canvas/use-save-words";
import { useWorkflowName } from "./workflow-canvas/use-workflow-name";
import { WorkflowStatesProvider, type WorkflowStates } from "./workflow-canvas/workflow-states";
import { savesForRun, useRecipeEdits } from "./workflow-canvas/use-recipe-edits";
import { overlayFor } from "./workflow-canvas/run-overlay";
import {
  useWorkflowRun,
} from "./workflow-canvas/use-workflow-run";
import { NOTHING_TO_RUN, RunDock, RunWords } from "./workflow-canvas/RunDock";
import { RunConfirmDialog, planRows } from "./workflow-canvas/RunConfirmDialog";
import { useRunConfirm } from "./workflow-canvas/use-run-confirm";
import { useWorkflowAssistant } from "./workflow-canvas/WorkflowAssistantHost";
import { HeaderHistory } from "./workflow-canvas/HeaderHistory";
import { ViewOnly } from "./workflow-canvas/view-only";
import { CanvasAside, type CanvasTells } from "./workflow-canvas/CanvasAside";
import { useOpenStep } from "./workflow-canvas/use-open-step";
import { WorkflowReading } from "./workflow-canvas/WorkflowReading";
import { PhoneTitle, PhoneTop } from "./phone/PhoneTop";
import { usePhonePage } from "./phone/phone-page";
import { makesFirstCopy, otherOwner, type Whose } from "./workflow-canvas/whose-results";
import { WorkflowFactsProvider, type WorkflowFacts } from "./workflow-canvas/workflow-facts";
import { TemplateCanvas, type TemplateCanvasSeam } from "./workflow-canvas/template-canvas";
import { usePathname } from "next/navigation";
import { contributePath, releasePath } from "@/components/shell/path-model";
import styles from "./WorkflowScreen.module.css";
import type { LastChange } from "./sharing/LastChanged";
import { HeadAttribution } from "./sharing/HeadAttribution";
import { acceptedDocumentFacts } from "./accepted-document-facts";
import { PathOwnerMark } from "./sharing/PeopleMarks";
import type { PersonLabel } from "./sharing/people";

/**
 * A workflow's page: the shell crumb carries its name, renamed inline as a
 * map is in the builder; the body is the canvas over the recipe and its
 * layout document. The four reads the canvas draws from — the recipe, the
 * layout, the tables list and the catalog — are one read with one Retry,
 * so pending, failed and content stay exclusive and nothing is written on
 * the way. The canvas library loads here and nowhere else.
 */

const WorkflowCanvas = dynamic(
  () =>
    import("./workflow-canvas/WorkflowCanvas").then((m) => m.WorkflowCanvas),
  { ssr: false, loading: () => null },
);

const subscribeNever = () => () => {};
const NOTHING_TOLD: CanvasTells = { unsaved: [], layout: null };
const NO_OPERATIONS: readonly OperationDef[] = [];

/** The crumb tail carries the path and nothing else: what the saves say is
 * drawn on the canvas's own stage. */

export function CrumbName({
  name,
  owner,
  facts = {},
  onRename,
  readOnly = false,
}: {
  name: string;
  /** The workflow's owner: named beside it when it is someone else's. */
  owner?: PersonLabel | null;
  facts?: LastChange;
  /** Ends once the server has answered, or could not. */
  onRename: (next: string) => Promise<void> | void;
  /** A Viewer's page: the name, no rename. */
  readOnly?: boolean;
}) {
  const waits = useWorkflowWaits();
  const renaming = usePlaceEdit(async (value) => {
    const next = value.trim();
    // One that is not taken is told, and kept, by the page's own card.
    if (next) await onRename(next);
    return null;
  }, NAME_LIMIT);
  const shown = renaming.shown(name);
  if (readOnly) {
    return (
      <span className={styles.crumbTail}>
        <span className={styles.crumbSep} data-path-stroke="">/</span>
        <span className={styles.plainName}>{name}</span>
        <PathOwnerMark owner={owner} />
      <HeadAttribution value={facts} />
      </span>
    );
  }
  return (
    <span className={styles.crumbTail}>
      <span className={styles.crumbSep} data-path-stroke="">/</span>
      {renaming.edit ? (
        <PlaceName label="Workflow name" part="name" edit={renaming} className={styles.nameInput} />
      ) : (
        <button
          className={styles.name}
          title={waits ? `${shown}. ${waits}` : `Rename ${shown}`}
          disabled={waits !== null}
          onClick={() => renaming.open(name)}
        >
          {shown}
        </button>
      )}
      <PathOwnerMark owner={owner} />
      <HeadAttribution value={facts} />
    </span>
  );
}

function WorkflowEditor({
  recoverySeed, onRecovered,
  id,
  viewOnly = false,
  runs = !viewOnly,
  template,
}: WorkflowRecoveryProps & {
  id: string;
  /** The page of whoever may not change the workflow, decided by the page
   * from their standing: the canvas is view-only and nothing on it edits. */
  viewOnly?: boolean;
  /** Whether its runs are offered: whoever may run it, which a frozen
   * workflow still allows to its Editors. */
  runs?: boolean;
  /** A template's workflow example on the template's page: its documents
   * come through this seam, the page owns the header, and nothing is read
   * from the recipe, run or dataset roads (template-canvas.tsx). */
  template?: TemplateCanvasSeam;
}) {
  const editorDocument = useMemo(() => new WorkflowDocument(id), [id]);
  const load = useCallback(async (): Promise<PageRead> => {
    const page = template ? await template.read() : (recoverySeed ?? await readWorkflowPage(id));
    editorDocument.install(page.recipe, page.layout);
    return page;
  }, [id, editorDocument, recoverySeed, template]);
  const { state, retry } = useAsync<PageRead>(load, `workflow:${id}`);
  // The live state: the first read seeds it; every accepted change
  // re-reads the recipe, an import re-reads the tables, a layout write
  // replaces the layout. The recipe's state is always the API's.
  const [live, setLive] = useState<PageRead | null>(null);
  // Seeded from the read as it lands, adjusted during render. Keyed on
  // the read's value, not the state object: the hook rebuilds that object
  // each render, and keying on it re-seeded for ever (the its error
  // screen on the first field run).
  const seedKey: unknown =
    state.status === "ready" ? state.value : state.status;
  const [seeded, setSeeded] = useState<unknown>(undefined);
  if (seeded !== seedKey) {
    setSeeded(seedKey);
    if (state.status === "ready") setLive(state.value);
    else if (state.status === "failed") setLive(null);
  }
  const refreshRecipe = useRecipeRefresh(id, editorDocument, setLive);
  const onLayoutWritten = useCallback((layout: LayoutRead) => {
    setLive((l) => (l ? { ...l, layout, recipe: { ...l.recipe, ...acceptedDocumentFacts(editorDocument.recipe) } } : l));
  }, [editorDocument]);
  // Add data: the workspace's dialog, its upload queue owned here so a
  // closed dialog never orphans a file on the way; a table it brings in
  // joins the pane and lands on the canvas as a loose source, the recipe
  // untouched.
  const [addDataOpen, setAddDataOpen] = useState(false);
  const [addSourceRequest, setAddSourceRequest] = useState<{
    names: string[];
    seq: number;
  } | null>(null);
  const importSeq = useRef(0);
  // Only the newest tables read lands, as the recipe's does.
  const tablesSeq = useRef(0);
  const latestTablesRead = useRef<Promise<boolean> | null>(null);
  const refreshTables = useCallback(async (): Promise<boolean> => {
    // A template's datasets are listed in no one's data: its listing is
    // the one its page handed over.
    if (template) return false;
    const mine = ++tablesSeq.current;
    const read = (async () => {
      try {
        const tables = await readTables();
        if (mine !== tablesSeq.current) return false;
        setLive((l) => (l ? { ...l, tables } : l));
        return true;
      } catch {
        // The next import re-reads again.
        return false;
      }
    })();
    latestTablesRead.current = read;
    const landed = await read;
    if (!landed && mine !== tablesSeq.current && latestTablesRead.current) return latestTablesRead.current;
    return landed;
  }, [template]);
  // One request per import, carrying every table it brought (a container
  // can hold several): the canvas places each as a loose source.
  const onTablesCreated = useCallback(
    (tables: { name: string }[]) => {
      void refreshTables();
      importSeq.current += 1;
      setAddSourceRequest({
        names: tables.map((t) => t.name),
        seq: importSeq.current,
      });
    },
    [refreshTables],
  );
  const uploadQueue = useUploadQueue({
    onFileImported: (tables) => onTablesCreated(tables),
    onListingStale: () => void refreshTables(),
  });
  const words = useSaveWords(editorDocument);
  const { sayFor, onLayout: onSaveState, onRecipe: onEditState, holdDrafts } = words;
  const { renamed, rename, sending, tried, failed: failedRename } = useWorkflowName(editorDocument, words);
  // The record's two buttons, in the header beside the theme toggle as the
  // builder's are (word after, -08-29); the canvas reports what they read
  // and hands the press.
  const [history, setHistory] = useState<HistoryChrome | null>(null);
  const onHistory = useCallback((state: HistoryChrome) => setHistory(state), []);
  const mounted = useSyncExternalStore(
    subscribeNever,
    () => true,
    () => false,
  );
  // A phone has no room for the canvas: the page is a list to read there,
  // with its own row at the top in the header's place. A template's workflow
  // is part of the template's page and keeps its canvas.
  const phone = usePhonePage(template ? null : "whole") !== null;
  const [openStep, setOpenStep] = useOpenStep();
  const [canvasSeen, setCanvasSeen] = useState(!phone);
  if (!phone && !canvasSeen) setCanvasSeen(true);
  // What stands on the canvas under the list, saved or not.
  const [onCanvas, setOnCanvas] = useState(NOTHING_TOLD);
  const headed = mounted && !phone;
  // The name stays there while the header is out of sight, with whatever is
  // being typed into it: its field is left, which saves it.
  const crumbSlot = mounted && canvasSeen
    ? document.getElementById("header-crumb-slot")
    : null;
  useLayoutEffect(() => {
    const field = document.activeElement as HTMLElement | null;
    if (phone && crumbSlot?.contains(field)) field?.blur();
  }, [crumbSlot, phone]);
  // The run chrome stands at the header's right corner, past the theme
  // toggle.
  const actionSlot = headed
    ? document.getElementById("header-actions-right")
    : null;
  // The header's left slot, before the theme toggle: how the run goes, then
  // Undo and Redo.
  const historySlot = headed
    ? document.getElementById("header-actions-left")
    : null;

  // Closing Add data settles the host-owned queue as the Data screen
  // does: what has not started stops and is named, a settled batch's
  // display is dropped, nothing keeps importing invisibly.
  const closeAddData = useCallback(() => {
    setAddDataOpen(false);
    const stopped = uploadQueue.dismiss();
    if (stopped > 0) {
      sayFor({
        owner: "import",
        text:
          stopped === 1
            ? "Stopped. 1 queued file was not started."
            : `Stopped. ${stopped} queued files were not started.`,
      }, 4000);
    }
    if (uploadQueue.current().settled) uploadQueue.reset();
  }, [uploadQueue, sayFor]);

  const edits = useRecipeEdits({
    document: editorDocument,
    id,
    onState: onEditState,
    onAccepted: refreshRecipe,
    onBroughtBack: refreshTables,
  });
  useEffect(() => holdDrafts(edits.drafts ?? null), [edits, holdDrafts]);
  // The workflow's runs: one owner for the list, the run in flight and
  // its polling; the tiles wear its words through the graph.
  const runPorts = useMemo(
    () => ({
      ...savesForRun(edits),
      onRecipeChanged: refreshRecipe,
      onTablesChanged: refreshTables,
      onRunSeen: () => undefined,
    }),
    [edits, refreshRecipe, refreshTables],
  );
  // A template's workflow has no runs to read.
  const runner = useWorkflowRun(id, runPorts, editorDocument, template !== undefined);
  useOpenSaves({
    // What waits in the open panel, as closing it sends it.
    send: () => void runner.flushPanel(),
    // The assistant's answer and a run that starts stand in the same queue,
    // and leaving does not wait for them; an edit behind them it does.
    open: () => editorDocument.editing,
    refused: () => editorDocument.stale || tried !== null || words.failed !== null || !!edits.drafts?.rejected(),
  });
  const editorPort = useWorkflowEditorPort(id, editorDocument, runner, refreshTables, setLive);
  // The assistant's door and open state: the door follows Undo and Redo in the header's left
  // group; the pane is the canvas's to mount, closed on every page open. A run resolved from
  // the pane that declared writes re-reads the recipe, the tables and the runs: a builder
  // action parked under its full policy may have touched this workflow.
  const onAssistantMutate = useCallback(() => {
    void refreshRecipe();
    void refreshTables();
    void runner.observe();
  }, [refreshRecipe, refreshTables, runner]);
  const assistant = useWorkflowAssistant(onAssistantMutate);
  const runOverlay = runner.state.overlaid
    ? overlayFor(runner.state.active)
    : null;
  // The start flow (behaviours 1, 4, 9) lives in the shared owner; the
  // guard and the pre-re-plan read stay this screen's, and whose workflow
  // it is, which decides what the question says and when it is asked.
  const reader = useSignedInSqlName();
  const whose: Whose = { owner: template ? null : live?.recipe.owner, reader };
  const {
    confirm,
    refusal,
    confirming,
    askRun,
    confirmRun,
    closeConfirm,
    dismissRefusal,
  } = useRunConfirm({
      runner,
      guard: () =>
        !live || live.recipe.steps.length === 0 ? NOTHING_TO_RUN : null,
      onPlanChanged: refreshRecipe,
      asks: (members) => makesFirstCopy(members, live?.recipe.steps ?? [], whose),
    });
  // A run under way answers a card about one that did not start.
  const activeRun = runner.state.active?.id;
  useEffect(() => { if (activeRun) dismissRefusal(); }, [activeRun, dismissRefusal]);
  const page = live;
  const name = renamed ?? page?.recipe.name ?? "";
  // The shell's path model: the canvas contributes its name and
  // membership; nothing renders while the page is unloaded.
  const canvasPath = usePathname();
  useEffect(() => {
    // A template's page names it in the path itself.
    if (!page || template) return;
    contributePath(canvasPath, {
      name,
      projectId: page.recipe.projectId,
    });
    return () => releasePath(canvasPath);
  }, [canvasPath, page, name, template]);
  const graph = useMemo(
    () =>
      page
        ? canvasGraph({
            steps: page.recipe.steps,
            layout: page.layout,
            tables: page.tables,
            operations: page.operations,
            run: runOverlay,
            home: page.recipe.home ?? null,
          })
        : null,
    [page, runOverlay],
  );
  const nodeOf = (id: string) => graph?.members.find((m): m is NodeMember => m.kind === "node" && m.id === id);
  // A table the reader just imported is their own: on someone else's
  // workflow its loose source is written qualified with their SQL name, so
  // it names their dataset rather than a same-named one of the home's.
  const home = page?.recipe.home ?? null;
  const sourceRequest = useMemo(
    () =>
      addSourceRequest && {
        ...addSourceRequest,
        names: addSourceRequest.names.map((n) => importedInHome(n, reader, home)),
      },
    [addSourceRequest, home, reader],
  );

  const stale = useSyncExternalStore(editorDocument.subscribe, editorDocument.snapshot, editorDocument.snapshot);
  const { later, known, askLater } = useLaterWorkflow(editorDocument, { id, stale, reader, operations: page?.operations ?? NO_OPERATIONS });
  const facts = useMemo<WorkflowFacts>(() => ({
    id, name, reader, later, askLater,
    owner: template ? null : page?.recipe.owner ?? null,
    ownerDeactivated: page?.recipe.ownerDeactivated ?? false,
    operations: page?.operations ?? [],
    drafts: edits.drafts ?? null,
    newName: tried,
  }), [askLater, edits, id, later, name, page, reader, template, tried]);
  const { readFailure } = runner.state;
  const states = useMemo<WorkflowStates>(() => ({
    whisper: words.whisper, failedSave: words.failed, failedRename,
    run: {
      refusal, dismiss: dismissRefusal, failure: readFailure,
      look: async () => (await Promise.all([runner.observe(), refreshRecipe(), refreshTables()]))[0],
    },
  }), [dismissRefusal, failedRename, refreshRecipe, refreshTables, refusal, readFailure, runner, words.failed, words.whisper]);

  const onListingStale = useCallback(() => void refreshTables(), [refreshTables]);
  // One button wherever the page's head is: over the canvas or over the list.
  const runDock = page && graph && (
    <RunDock
      runner={runner}
      empty={page.recipe.steps.length === 0}
      onRunAll={() => void askRun(null)}
    />
  );

  return (
    <DocumentEditorContext.Provider value={editorPort}>
    <CanvasRecoveryContext.Provider value={{ document: editorDocument, recover: async () => {
      await editorDocument.idle();
      try {
        const seed = await readWorkflowPage(id);
        editorDocument.dispose();
        onRecovered?.(seed);
      } catch (cause) {
        // Out of reach by now: no matter of the connection, and the card says it.
        if (!(cause instanceof DocumentGone)) throw cause;
        editorDocument.halt({ kind: "gone" });
      }
    } }}>
    <ViewOnly value={viewOnly} runs={runs}>
    <TemplateCanvas value={template ?? null}>
    <WorkflowFactsProvider value={facts}>
    <WorkflowStatesProvider value={states}>
    <div className={styles.screen} data-workflow-frame data-view-only={viewOnly || undefined}>
      {!template && crumbSlot &&
        page &&
        createPortal(
          <CrumbName name={name} owner={page.recipe.owner} facts={known ?? page.recipe} onRename={rename} readOnly={viewOnly} />,
          crumbSlot,
        )}
      {!template && historySlot &&
        page &&
        graph &&
        history &&
        createPortal(
          <>
            <RunWords runner={runner} />
            <HeaderHistory history={history} assistant={assistant} />
          </>,
          historySlot,
        )}
      {!template && actionSlot && runDock && createPortal(runDock, actionSlot)}
      {phone && (
        <PhoneTop back="/workflows">
          <PhoneTitle title={sending ?? name}>{(sending ?? name) || "Workflow"}</PhoneTitle>
          {runDock}
        </PhoneTop>
      )}
      {confirm && graph ? (
        <RunConfirmDialog
          plan={confirm.plan}
          from={confirm.from?.label ?? null}
          rows={planRows(confirm.plan, (id) => nodeOf(id)?.step, (step) => nodeOf(step.id)?.label ?? step.operation, whose)}
          copiesOf={otherOwner(whose)}
          notice={confirm.notice}
          busy={confirming !== null}
          saving={confirming === "saving"}
          onConfirm={() => void confirmRun()}
          onClose={closeConfirm}
        />
      ) : null}
      <AsyncState
        state={state}
        onRetry={retry}
        pendingLabel="Reading the workflow…"
      >
        {() =>
          page && graph ? (
            <>
              {phone && (
                <WorkflowReading
                  graph={graph}
                  layout={onCanvas.layout ? { ...page.layout, ...onCanvas.layout } : page.layout}
                  tables={page.tables}
                  operations={page.operations}
                  runner={runner}
                  unsaved={onCanvas.unsaved}
                  open={openStep}
                  onOpen={setOpenStep}
                  onListingStale={onListingStale}
                />
              )}
              {canvasSeen && (
                <CanvasAside aside={phone} land={runner.flushPanel} onTold={setOnCanvas}>
                  <WorkflowCanvas
                    key={id}
                    id={id}
                    graph={graph}
                    layout={page.layout}
                    tables={page.tables}
                    operations={page.operations}
                    onSaveState={onSaveState}
                    onEditState={onEditState}
                    onHistory={onHistory}
                    onLayoutWritten={onLayoutWritten}
                    edits={edits}
                    onAddData={() => setAddDataOpen(true)}
                    addSourceRequest={sourceRequest}
                    runner={runner}
                    onRunFrom={(from) => void askRun(from)}
                    onListingStale={onListingStale}
                    assistant={assistant}
                    recipeName={name}
                  />
                </CanvasAside>
              )}
            </>
          ) : null
        }
      </AsyncState>
      <AddDataDialog
        open={addDataOpen}
        onClose={closeAddData}
        onTableCreated={(table) => {
          onTablesCreated([table]);
          closeAddData();
        }}
        onPostgisTableCreated={(table) => onTablesCreated([table])}
        uploadQueue={uploadQueue}
      />
    </div>
    </WorkflowStatesProvider>
    </WorkflowFactsProvider>
    </TemplateCanvas>
    </ViewOnly>
    </CanvasRecoveryContext.Provider>
    </DocumentEditorContext.Provider>
  );
}

export const WorkflowScreen = withWorkflowRecovery(WorkflowEditor);
