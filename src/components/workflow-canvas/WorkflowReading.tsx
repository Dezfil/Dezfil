"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type { OperationDef } from "@/lib/operations/catalog";
import { renderNoteBody } from "@/lib/note-markdown";
import { AddToMapDialog, tableSubject } from "../AddToMapDialog";
import { formatCount, type TableListing } from "../api";
import { geometryGlyphType } from "../geometry-class";
import { RunInitiator } from "../sharing/RunInitiator";
import { ResultTable } from "../sql/ResultTable";
import { counted } from "@/lib/counted";
import { Button } from "../ui/Button";
import { EngineWords } from "../ui/EngineWords";
import { ErrorNote } from "../ui/ErrorNote";
import { CheckIcon, PencilIcon, RerunIcon, WarnIcon } from "../ui/icons";
import { GeometryGlyph, OperationGlyph } from "../ui/operation-icons";
import { Spinner } from "../Spinner";
import { formatRelativeTime } from "../when";
import { addToMapFor, notesFor, resolveShown, STATUS } from "./band-selection";
import { WorkflowSaveLine, WorkflowStateCards } from "./CanvasSaveStatus";
import { notSaved } from "./edit-drafts";
import { NO_ROWS } from "./DataTab";
import type { CanvasGraph, NodeMember, SourceMember } from "./graph";
import { typedName } from "./home-names";
import { NodeCallouts } from "./NodeCallouts";
import { callouts } from "./node-panel-model";
import { readNoteText } from "./note-text";
import type { LayoutNote, LayoutRead } from "./placement";
import { messageLines, runFacts, workflowReading, type ReadingStep } from "./reading";
import { RUN_WAITS_FOR, useRunWaits } from "./run-waits";
import type { UnsavedChange } from "./unsaved-changes";
import { useDatasetReads } from "./use-dataset-reads";
import { useHeldBack } from "./use-unsaved-changes";
import type { WorkflowRunner } from "./use-workflow-run";
import { useRunsOffered, useViewOnly } from "./view-only";
import { ownCopy } from "./whose-results";
import { useWorkflowFacts } from "./workflow-facts";
import styles from "./WorkflowReading.module.css";

/** How many messages stand there before all are asked for. */
const FIRST = 5;
const MARKDOWN = { headings: true, code: true, inertImages: true } as const;

/**
 * A workflow's page on a phone: what it reads, its steps in the order they
 * run with what became of each, and what the last runs left behind. A step
 * opens on its rows. Nothing here changes the workflow, and the foot says
 * why to whoever could change it in a wider window.
 */
export function WorkflowReading({ graph, layout, tables, operations, runner, unsaved, open, onOpen, onListingStale }: {
  graph: CanvasGraph;
  layout: LayoutRead;
  tables: TableListing[];
  operations: OperationDef[];
  runner: WorkflowRunner;
  /** What was changed in a wider window and is not saved. */
  unsaved: readonly UnsavedChange[];
  /** The step that shows its rows. */
  open: string | null;
  onOpen: (stepId: string | null) => void;
  /** A dataset the listing still held is gone: the page reads it again. */
  onListingStale: () => void;
}) {
  const reading = useMemo(() => workflowReading(graph, layout), [graph, layout]);
  const viewOnly = useViewOnly();
  const [subject, setSubject] = useState<string | null>(null);
  const { sources, loose, steps, sourceNotes, notes } = reading;
  return (
    <div className={styles.page} data-workflow-reading>
      <Facts runner={runner} count={steps.length} />
      <div className={styles.states}>
        <WorkflowStateCards changes={unsaved} seen={false} />
        <WorkflowSaveLine />
      </div>
      {sources.length + loose.length > 0 && (
        <section className={styles.card} aria-labelledby="reading-sources">
          <h2 className={styles.heading} id="reading-sources">Sources</h2>
          {sources.length > 0 && <ul className={styles.rows}>{sources.map((s) => <Source key={s.id} source={s} />)}</ul>}
          {loose.length > 0 && (
            <>
              <h3 className={styles.apart} id="reading-loose">Read by no step</h3>
              <ul className={styles.rows} aria-labelledby="reading-loose">{loose.map((s) => <Source key={s.id} source={s} />)}</ul>
            </>
          )}
          <Notes of={sourceNotes} />
        </section>
      )}
      <section className={styles.card} aria-labelledby="reading-steps">
        <h2 className={styles.heading} id="reading-steps">Steps</h2>
        {steps.length === 0 ? <p className={styles.nothing}>This workflow has no steps yet.</p> : (
          <ol className={styles.rows}>
            {steps.map((step) => (
              <Step
                key={step.member.id}
                step={step}
                tables={tables}
                operation={operations.find((o) => o.id === step.member.step.operation) ?? null}
                open={open === step.member.id}
                onOpen={(shown) => onOpen(shown ? step.member.id : null)}
                onAddToMap={setSubject}
                onListingStale={onListingStale}
              />
            ))}
          </ol>
        )}
      </section>
      {notes.length > 0 && (
        <section className={styles.card} aria-labelledby="reading-notes">
          <h2 className={styles.heading} id="reading-notes">Notes</h2>
          <Notes of={notes} />
        </section>
      )}
      <Messages runner={runner} graph={graph} />
      {!viewOnly && <p className={styles.foot}>Adding and changing steps needs a wider window.</p>}
      {/* The closed key is no table name: a registered name never carries a bracket. */}
      <AddToMapDialog key={subject ?? "<closed>"} subject={tableSubject(subject)} onClose={() => setSubject(null)} />
    </div>
  );
}

/** How the run goes, or how the last one went, whose it was and when. */
function Facts({ runner, count }: { runner: WorkflowRunner; count: number }) {
  const waits = useRunWaits(runner) !== null;
  const { tone, words, last } = waits ? { tone: "busy", words: RUN_WAITS_FOR, last: null } : runFacts(runner.state, count);
  return (
    <p className={styles.facts} data-tone={tone} role="status">
      <i aria-hidden="true" />
      <span>
        {words}
        {last && <> · {last.runner && <><RunInitiator actor={last.runner} />, </>}{formatRelativeTime(last.finishedAt)}</>}
      </span>
    </p>
  );
}

function Source({ source }: { source: SourceMember }) {
  const { name, missing, table } = source;
  return (
    <li className={styles.source} data-source={name} data-missing={missing || undefined}>
      <span className={styles.tile} data-kind={table?.geometryColumn ? "spatial" : "none"}><GeometryGlyph geometryType={geometryGlyphType(table)} /></span>
      <code>{name}</code>
      <span className={styles.end}>{missing ? "No longer available" : table && counted(table.rowCount, "row")}</span>
    </li>
  );
}

function Notes({ of }: { of: readonly LayoutNote[] }) {
  return of.map((note) => {
    const { label, body } = readNoteText(note.text);
    return (
      <div key={note.id} role="note" className={styles.note} data-reading-note data-color={note.color}>
        {label && <b>{label}</b>}
        {renderNoteBody(body, MARKDOWN)}
      </div>
    );
  });
}

function Step({ step: { member, reads, over, under }, tables, operation, open, onOpen, onAddToMap, onListingStale }: {
  step: ReadingStep;
  tables: TableListing[];
  operation: OperationDef | null;
  open: boolean;
  onOpen: (shown: boolean) => void;
  onAddToMap: (table: string) => void;
  onListingStale: () => void;
}) {
  const opener = useRef<HTMLButtonElement>(null);
  const runs = useRunsOffered();
  const wrong = useHeldBack().get(member.id);
  const rows = resolveShown(member, tables);
  const panel = `step-${member.id}`;
  return (
    <li className={styles.step} data-step={member.id}>
      <Notes of={over} />
      <button ref={opener} type="button" className={styles.opener} aria-expanded={open} aria-controls={open ? panel : undefined} onClick={() => onOpen(!open)}>
        <span className={styles.tile} data-grp={member.group ?? undefined}><OperationGlyph symbol={member.symbol} /></span>
        <span className={styles.names}>
          <b>{member.label}</b>
          <code>{member.outputName}</code>
        </span>
        <State member={member} rows={rows.kind === "dataset" ? rows.table.rowCount : null} />
      </button>
      {open && (
        <div className={styles.opened} id={panel}>
          {reads.length > 0 && (
            <p className={styles.from}>
              From {reads.map((read, i) => <span key={read.id}>{i > 0 && ", "}<code data-missing={read.missing || undefined}>{read.name}</code></span>)}
            </p>
          )}
          <NodeCallouts
            step={member.step}
            marks={[
              ...(wrong ? [{ key: "held_back", tone: "bad" as const, head: notSaved(), body: wrong }] : []),
              ...callouts(member, operation, runs),
            ]}
          />
          <StepRows
            member={member}
            tables={tables}
            onAddToMap={onAddToMap}
            onListingStale={onListingStale}
            onHide={() => { onOpen(false); opener.current?.focus(); }}
          />
        </div>
      )}
      <Notes of={under} />
    </li>
  );
}

/** What stands at the end of a step's row: its rows once it is up to date or
 * while it is made anew, and else what is the matter with it. */
function State({ member: { step, state }, rows }: { member: NodeMember; rows: number | null }) {
  const { tone, badge } = state;
  const mine = ownCopy(step, useWorkflowFacts());
  // The reader's own result is theirs to see: the steps after it cannot.
  const word = mine && state.word === "output not available" ? "not in the project" : state.word;
  const calm = word === "up to date" || word === "running";
  return (
    <span className={styles.end} data-tone={tone}>
      {calm && rows !== null && <span>{counted(rows, "row")}</span>}
      <span className={calm ? styles.heard : styles.word}>{word}</span>
      {badge && (
        <i className={styles.mark} data-s={badge} aria-hidden="true">
          {badge === "spinner" ? <Spinner size={16} /> : badge === "check" ? <CheckIcon /> : badge === "rerun" ? <RerunIcon /> : badge === "edit" ? <PencilIcon /> : <WarnIcon />}
        </i>
      )}
    </span>
  );
}

const HEAD = 46, ROW = 33, FOOT = 44, TALLEST = 268;

/** A step's rows, read when it opens and again once it was made anew. */
function StepRows({ member, tables, onAddToMap, onListingStale, onHide }: {
  member: NodeMember;
  tables: TableListing[];
  onAddToMap: (table: string) => void;
  onListingStale: () => void;
  onHide: () => void;
}) {
  const listed = resolveShown(member, tables);
  const table = listed.kind === "dataset" ? listed.table : null;
  const { inspection, retry } = useDatasetReads(table && { id: table.id, name: typedName(table), producedAt: table.importedAt, renewal: 0, features: false });
  // Another table that took the name since is not this step's result.
  const gone = table !== null && (inspection.status === "gone" || (inspection.status === "read" && inspection.value.id !== table.id));
  const lost = gone ? table.id : null;
  useEffect(() => { if (lost) onListingStale(); }, [lost, onListingStale]);
  const shown = gone ? ({ kind: "deleted" } as const) : listed;
  const toMap = addToMapFor(shown);
  const cut = inspection.status === "read" && inspection.value.rowCount > inspection.value.preview.length;
  if (member.step.conditions.includes("output_unavailable")) return null;
  return (
    <>
      {shown.kind !== "dataset" ? (
        <p className={styles.nothing}>
          {shown.kind === "unproduced" ? "No rows yet. They stand here once the step has run." : STATUS[shown.kind].big}
        </p>
      ) : inspection.status === "failed" ? (
        <ErrorNote message={inspection.message} onRetry={retry} />
      ) : inspection.status === "read" ? (
        <>
          {notesFor(member, shown).slice(0, 1).map((words) => <p key={words} className={styles.from}>{words}</p>)}
          <div
            className={styles.table}
            style={{ height: Math.min(TALLEST, HEAD + ROW * Math.max(2, inspection.value.preview.length) + (cut ? FOOT : 0)) }}
          >
            <ResultTable
              columns={inspection.value.columns}
              rows={inspection.value.preview}
              geometryColumn={inspection.value.geometryColumn}
              plainKinds
              footer={cut ? `Showing the first ${formatCount(inspection.value.preview.length)} of ${formatCount(inspection.value.rowCount)} rows.` : null}
              emptyText={NO_ROWS}
            />
          </div>
        </>
      ) : (
        <p className={styles.nothing} role="status"><Spinner /> Reading the rows…</p>
      )}
      <div className={styles.acts}>
        {shown.kind === "dataset" && <Button onClick={onHide}>Hide rows</Button>}
        {toMap.kind === "available" && <Button variant="quiet" onClick={() => onAddToMap(toMap.name)}>Add to a map</Button>}
      </div>
    </>
  );
}

/** What the runs left behind, the newest first. */
function Messages({ runner, graph }: { runner: WorkflowRunner; graph: CanvasGraph }) {
  const [all, setAll] = useState(false);
  const { runs } = runner.state;
  const lines = useMemo(() => {
    const labels = new Map(graph.members.map((m) => [m.id, m.kind === "node" ? m.label : m.name]));
    return messageLines(runs, (id) => labels.get(id) ?? null);
  }, [graph, runs]);
  if (lines.length === 0) return null;
  return (
    <section className={styles.card} aria-labelledby="reading-messages">
      <h2 className={styles.heading} id="reading-messages">Messages</h2>
      <ul className={styles.rows}>
        {(all ? lines : lines.slice(0, FIRST)).map((line) => (
          <li key={line.id} className={styles.message} data-level={line.level}>
            <span>{line.lead && <b>{line.lead} </b>}<EngineWords text={line.text} /></span>
            <time dateTime={line.time}>{formatRelativeTime(line.time)}</time>
          </li>
        ))}
      </ul>
      {lines.length > FIRST && (
        <Button variant="quiet" className={styles.more} aria-expanded={all} onClick={() => setAll(!all)}>
          {all ? "Show fewer" : `Show all ${formatCount(lines.length)}`}
        </Button>
      )}
    </section>
  );
}
