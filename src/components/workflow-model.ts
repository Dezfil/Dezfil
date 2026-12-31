import type { AccountActor } from "@/lib/account-actor";
import type { RecipeOrigin } from "@/lib/metadata/recipes";
import type { RecipeSummary, WorkflowStatus } from "@/lib/operations/recipe-summary";
import { whoLosesIt } from "./map-deletion";
import type { Place } from "./projects/access-model";
import { activeMembers } from "./sharing/share-model";

/**
 * What the workflows list reads and how it words it.
 *
 * The facts — origin, present reads, the summary — come from the recipe API;
 * this module only maps them to chips, filters and sorts, so the page invents
 * no classification of its own.
 */

/** A stale cause as the API reports it (the table, and its producer when
 * one of this workflow's nodes makes it). */
export interface StaleCause {
  reason: string;
  tableId: string;
  tableName: string;
  producedByStepId?: string;
}

/** A missing input as the API reports it; `throughStepId` when the node is
 * broken because a producer upstream is. */
export interface MissingInput {
  tableId: string;
  tableName: string;
  throughStepId?: string;
}

export interface LatestAttempt {
  state: string;
  startedAt?: string;
  finishedAt?: string;
  warnings?: string[];
  error?: { code: string; message: string };
}

/** A step as the recipe read publishes it:
 * the fields the workflow surfaces read, typed as the server sends them.
 * Nothing here is derived on the client. */
export interface WorkflowStep {
  id: string;
  ordinal: number;
  operation: string;
  parameters: Record<string, unknown>;
  /** The server's one-sentence account of the active definition. */
  summary?: string;
  /** A pending edit awaiting a successful run; null when there is none. */
  proposedParameters: Record<string, unknown> | null;
  output: { id: string; name: string | null; runner?: { name: string; sqlName: string } } | null;
  /** Other people's latest outputs of the step that the reader reaches,
   * each their own dataset. */
  otherOutputs?: { id: string; name: string; runner: { name: string; sqlName: string } }[];
  /** The first condition — what a one-word surface would show. */
  condition: string;
  /** Every condition true of the step, in the API's precedence. */
  conditions: string[];
  /** Why it is stale, when it is; empty otherwise. */
  causes: StaleCause[];
  /** What it lost, when it is broken; empty otherwise. */
  missingInputs: MissingInput[];
  /** The recorded lineage of the last successful run. */
  inputs: { id: string; name: string }[];
  /** What it would read on its next run. */
  reads: string[];
  latestAttempt: LatestAttempt | null;
  lastSuccessAt: string | null;
  /** Set when the output is a template's bundled result: the template's
   * own on its page, or one that came with a copy of it, which no run made
   * (its first run replaces it). */
  templateResult?: { template: string; version: number } | null;
}

export type ChipTone = "ok" | "warn" | "bad" | "muted" | "accent";

/** One node's state word on the workflow page, in the API's precedence:
 * un-runnable before un-current, a run in flight first of all. */
export function nodeState(step: WorkflowStep): { label: string; tone: ChipTone } {
  const attempt = step.latestAttempt?.state ?? null;
  if (attempt === "running") return { label: "running", tone: "accent" };
  if (attempt === "queued") return { label: "queued", tone: "muted" };
  const conditions = step.conditions;
  if (conditions.includes("broken")) return { label: "cannot run", tone: "bad" };
  if (attempt === "failed") return { label: "run failed", tone: "bad" };
  if (conditions.includes("output_missing")) return { label: "output deleted", tone: "warn" };
  if (conditions.includes("output_unavailable")) return { label: "output not available", tone: "muted" };
  if (conditions.includes("stale")) return { label: "stale", tone: "warn" };
  if (step.proposedParameters) return { label: "edited", tone: "warn" };
  if (conditions.includes("never_run")) return { label: "never run", tone: "muted" };
  return { label: "up to date", tone: "ok" };
}

export interface WorkflowListing {
  lastChangedAt?: string | null;
  lastChangedBy?: AccountActor | null;
  editRevision?: string;
  id: string;
  name: string;
  origin: RecipeOrigin;
  /** The project this workflow is in; null = not in one. */
  projectId: string | null;
  /** Its owner, and the SQL name of its SQL home. */
  owner?: { name: string; sqlName: string };
  /** Its owner's account is deactivated: nobody can change the workflow. */
  ownerDeactivated?: boolean;
  home?: string;
  createdAt: string;
  updatedAt: string;
  summary: RecipeSummary;
  steps: WorkflowStep[];
}

export type WorkflowsFilter = "all" | "attention" | "never";
export type WorkflowsSort = "edited" | "created" | "name";
export const WORKFLOW_SORTS = ["edited", "created", "name"] as const;

/** The one chip a card wears, worded from the API's status. That all is up to
 * date is a plain fact and nothing live: grey like the others, and told apart
 * from them by its tick. */
export function chipFor(summary: RecipeSummary): { label: string; tone: ChipTone; tick?: true } {
  const n = summary.count;
  const table: Record<WorkflowStatus, { label: string; tone: ChipTone; tick?: true }> = {
    empty: { label: "Empty", tone: "muted" },
    cannot_run: { label: `${n} cannot run`, tone: "bad" },
    in_progress: { label: `${n} in progress`, tone: "accent" },
    failed: { label: `${n} failed`, tone: "bad" },
    run_again: { label: `${n} to run again`, tone: "warn" },
    never_run: { label: "Never run", tone: "muted" },
    partly_never_run: { label: `${n} never run`, tone: "muted" },
    up_to_date: { label: "Up to date", tone: "muted", tick: true },
  };
  return table[summary.status];
}

/** *Needs attention* keeps cannot-run, failed and to-run-again; *Never run*
 * keeps non-empty workflows in which no node has produced an output. */
export function passesFilter(w: WorkflowListing, filter: WorkflowsFilter): boolean {
  const s = w.summary.status;
  if (filter === "attention") return s === "cannot_run" || s === "failed" || s === "run_again";
  if (filter === "never") return s === "never_run";
  return true;
}

export function matchesQuery(w: WorkflowListing, query: string): boolean {
  const q = query.trim().toLowerCase();
  return q === "" || w.name.toLowerCase().includes(q);
}

export function sortWorkflows(list: WorkflowListing[], sort: WorkflowsSort): WorkflowListing[] {
  const out = [...list];
  if (sort === "name") out.sort((a, b) => a.name.localeCompare(b.name));
  else if (sort === "created") out.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  else out.sort((a, b) => (b.lastChangedAt ?? "").localeCompare(a.lastChangedAt ?? ""));
  return out;
}

export const nodeWord = (n: number) => (n === 1 ? "node" : "nodes");
export const sourceWord = (n: number) => (n === 1 ? "source" : "sources");

/** What a workflow's armed delete asks and its hint: who loses the workflow
 * besides its owner, and how many datasets its nodes have made, which the
 * deletion leaves in Data. The button has room for one of them. */
export function deleteWords(datasets: number, place: Place | null = null): { question: string; loses: string | null; hint: string } {
  const stay = datasets === 1 ? "1 dataset stays" : `${datasets} datasets stay`;
  const stays = datasets === 0 ? "It has no datasets that would stay." : `Its ${stay} in Data.`;
  const loses = place && whoLosesIt(place);
  if (loses === null) return { question: datasets === 0 ? "Delete?" : `Delete? ${stay}`, loses, hint: `Click again to delete. ${stays}` };
  const count = place?.kind === "own" ? (place.people.status === "ready" ? activeMembers(place.people.people).length : null) : undefined;
  const others = count === undefined ? "Others lose" : count === null ? "Others may lose" : count === 1 ? "1 person loses" : `${count} people lose`;
  return { question: `Delete? ${others} it too`, loses, hint: `Click again to delete. ${loses} ${stays}` };
}
