import type { AccountActor } from "@/lib/account-actor";
import { NODE_H, NODE_W, type Position } from "./arrange";
import type { CanvasGraph, CanvasMember, NodeMember, SourceMember } from "./graph";
import { composeLog, outcomeText, type Level } from "./messages";
import { readNoteText } from "./note-text";
import { initialPositions, type LayoutNote, type LayoutRead } from "./placement";
import { settledCount, type WorkflowRun } from "./run-overlay";
import type { WorkflowRunState } from "./use-workflow-run";

/**
 * A workflow as a list, for a page that has no room for its canvas: the same
 * graph, read from top to bottom. The steps stand in the order a run takes
 * them, which is the order the server keeps them in: a step reads only what a
 * step before it wrote. Pure; nothing here draws, runs or changes a thing.
 */

/** What a step reads: a source, or an earlier step's result. */
export interface StepRead {
  id: string;
  name: string;
  /** The table is gone. */
  missing: boolean;
  ofStep: boolean;
}

export interface ReadingStep {
  member: NodeMember;
  /** Its turn in a run, from 1. */
  at: number;
  reads: StepRead[];
  /** The notes that begin with it, and those beside it. */
  over: LayoutNote[];
  under: LayoutNote[];
}

export interface WorkflowReading {
  steps: ReadingStep[];
  /** The tables the steps read now, in the order they come to them. */
  sources: SourceMember[];
  /** On the canvas, and read by no step. */
  loose: SourceMember[];
  sourceNotes: LayoutNote[];
  /** The notes of a workflow without a step or a source to stand with. */
  notes: LayoutNote[];
}

export function workflowReading(graph: CanvasGraph, layout: LayoutRead): WorkflowReading {
  const members = new Map(graph.members.map((m) => [m.id, m]));
  const steps = graph.members
    .filter((m): m is NodeMember => m.kind === "node")
    .sort((a, b) => a.step.ordinal - b.step.ordinal)
    .map((member, i): ReadingStep => ({ member, at: i + 1, reads: readsOf(member.id, graph, members), over: [], under: [] }));
  const order = new Set(steps.flatMap((s) => s.reads.map((r) => r.id)));
  const reading: WorkflowReading = {
    steps,
    sources: [...order].map((id) => members.get(id)).filter((m): m is SourceMember => m?.kind === "source"),
    loose: graph.members.filter((m): m is SourceMember => m.kind === "source" && m.loose),
    sourceNotes: [],
    notes: [],
  };
  placeNotes(reading, graph, layout);
  return reading;
}

/** What a step reads now, each table once. What it was built from and no
 * longer reads is history, which the canvas alone draws. */
function readsOf(step: string, graph: CanvasGraph, members: ReadonlyMap<string, CanvasMember>): StepRead[] {
  const reads = new Map<string, StepRead>();
  for (const edge of graph.edges) {
    if (edge.to !== step || edge.time === "lineage" || reads.has(edge.from)) continue;
    const from = members.get(edge.from);
    if (!from) continue;
    reads.set(edge.from, {
      id: edge.from,
      name: from.kind === "source" ? from.name : from.outputName || from.label,
      missing: from.kind === "source" && from.missing,
      ofStep: from.kind === "node",
    });
  }
  return [...reads.values()];
}

/** How far the note's box is from the tile's; 0 where they touch. */
function apart(note: LayoutNote, at: Position): number {
  const dx = Math.max(note.x - (at.x + NODE_W), at.x - (note.x + note.w), 0);
  const dy = Math.max(note.y - (at.y + NODE_H), at.y - (note.y + note.h), 0);
  return Math.hypot(dx, dy);
}

const around = (note: LayoutNote, at: Position): boolean => {
  const x = at.x + NODE_W / 2, y = at.y + NODE_H / 2;
  return x >= note.x && x <= note.x + note.w && y >= note.y && y <= note.y + note.h;
};

/** A note says something about what it stands with on the canvas: one drawn
 * around steps comes before the first of them, any other after the step
 * nearest to it, or with the sources. */
function placeNotes(reading: WorkflowReading, graph: CanvasGraph, layout: LayoutRead): void {
  const notes = layout.notes.filter((note) => readNoteText(note.text).body.trim() !== "");
  if (notes.length === 0) return;
  const places = initialPositions(graph, layout);
  const shown = new Set([...reading.sources, ...reading.loose].map((s) => s.id));
  for (const note of notes) {
    const first = reading.steps.find((s) => places[s.member.id] && around(note, places[s.member.id]));
    if (first) { first.over.push(note); continue; }
    let nearest: { to: LayoutNote[]; far: number } | null = null;
    const offer = (to: LayoutNote[], at: Position | undefined) => {
      if (!at) return;
      const far = apart(note, at);
      if (!nearest || far < nearest.far) nearest = { to, far };
    };
    for (const step of reading.steps) offer(step.under, places[step.member.id]);
    for (const id of shown) offer(reading.sourceNotes, places[id]);
    ((nearest as { to: LayoutNote[] } | null)?.to ?? reading.notes).push(note);
  }
}

export interface RunFacts {
  tone: "ok" | "warn" | "bad" | "muted" | "busy";
  words: string;
  /** The run the words are about, once it is over. */
  last: { runner: AccountActor | null; finishedAt: string } | null;
}

const steps = (n: number) => `${n} step${n === 1 ? "" : "s"}`;
const TONE = { completed: "ok", partly_completed: "warn", cancelled: "warn", interrupted: "warn", failed: "bad" } as const;

/** How the workflow's run goes, or how the last one went. */
export function runFacts(state: Pick<WorkflowRunState, "runs" | "active" | "phase" | "ended">, count: number): RunFacts {
  const { active, phase } = state;
  if (phase === "cancelling") return { tone: "busy", words: "Cancelling…", last: null };
  if (active && active.outcome === null) {
    const total = active.members.length;
    return { tone: "busy", words: `Running step ${Math.min(settledCount(active) + 1, total)} of ${total}`, last: null };
  }
  const over = state.ended ?? state.runs.find((run) => run.outcome !== null && run.finishedAt !== null);
  if (over?.outcome && over.finishedAt) {
    const words = outcomeText(over);
    return {
      tone: TONE[over.outcome],
      words: over.outcome === "completed" ? `${words} · ${steps(over.members.length)}` : words,
      last: { runner: over.runner ?? null, finishedAt: over.finishedAt },
    };
  }
  return { tone: "muted", words: count === 0 ? "No steps yet" : `Never run · ${steps(count)}`, last: null };
}

export interface MessageLine {
  id: string;
  level: Level;
  /** Whose line it is, by the step's name; null for the run's own. */
  lead: string | null;
  text: string;
  time: string;
}

/** What the runs left behind, newest first: what each step wrote or why it
 * did not, and how each run ended. That something started is no news once it
 * is over. */
export function messageLines(runs: WorkflowRun[], labelOf: (stepId: string) => string | null): MessageLine[] {
  return composeLog(runs).filter((entry) => entry.level !== "info").map(({ id, level, node, stepId, text, time }) => ({
    id, level, time,
    lead: node && ((stepId && labelOf(stepId)) || node),
    text: node && text.startsWith(`${node} `) ? text.slice(node.length + 1) : text,
  }));
}
