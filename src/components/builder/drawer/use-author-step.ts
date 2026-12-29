"use client";

import { tableReference } from "@/components/sql/sql-draft";

import { useCallback, useContext, useEffect, useRef, useState } from "react";
import { editHeaders } from "@/lib/edit-basis";
import { DocumentEditorContext, useEditorRequest } from "../../document-editor-context";
import { unexplainedAnswer } from "../../failure-copy";
import type { RecipeSummary } from "./recipe-model";
import { readApiFailure, type TableListing } from "../../api";
import type { AuthoredStep } from "./ParameterForm";
import { PollAbandoned, pollUntilTerminal } from "./poll";
import { NOT_TAKEN, runEnd, withoutReason, type RunEnd, type RunPart, type RunTrouble } from "./run-end";

/**
 * Authoring a step and running it — the headline deliverable.
 *
 * **Nothing is created until Run.** A user who opens the door, reads the form
 * and leaves adds nothing to the workspace: the recipe, its step and its
 * dataset all come into existence at the same gesture. That is what makes the
 * index's draft rule cheap and what makes *Analyze…* free to press.
 *
 * **Every call is one published** — create a recipe, add a
 * step, run it, poll the run, and (when asked) create a layer over the result
 * through the map's own layer route.
 */

interface RunView {
  id: string;
  state: "queued" | "running" | "succeeded" | "failed" | "cancelled";
  output?: { id: string; name: string };
  error?: { code: string; message: string };
  warnings?: string[];
}

export interface AuthorOutcome {
  recipeId: string;
  stepId: string;
  output?: { id: string; name: string };
  /** The created layer, when the layer service accepted the result — carried
   * so the builder can select it. Null for a table-only result, for a
   * refused layer and for one nobody knows of; `end` and the notice say
   * which. */
  layerId: string | null;
  layerName: string | null;
  /** The completed table's own facts, for the success face. */
  rows: number | null;
  geometryType: string | null;
  /** Whether a geometry column exists — an empty spatial result types null
   * but is still spatial, and still a layer. Null when it could not be read. */
  spatial: boolean | null;
  /** What the user is told afterwards. */
  notice: string | null;
  /** What went wrong after the dataset was made. */
  end: RunEnd | null;
}

/** A run that did not end as it should, and which form asked for it. */
export interface RunFailure {
  tool: string;
  form: symbol;
  end: RunEnd;
}

class RunError extends Error implements RunTrouble {
  constructor(readonly part: RunPart, readonly code: string | null, readonly words: string | null) {
    super(words ?? part);
  }
}

/** What an answer brings, or what is known without it. */
async function answer<T>(part: RunPart, asked: Promise<Response>): Promise<T> {
  let response: Response;
  try {
    response = await asked;
  } catch {
    throw new RunError(part, null, unexplainedAnswer(504));
  }
  if (!response.ok) {
    const { code, message, unread } = await readApiFailure(response);
    const turnedAway = response.status === 429 || response.status === 503;
    throw new RunError(part, !unread ? code : turnedAway ? NOT_TAKEN : null, message);
  }
  try {
    return (await response.json()) as T;
  } catch {
    // It broke off on the way.
    throw new RunError(part, null, unexplainedAnswer(504));
  }
}

/** How long a lost connection is waited for. */
const ASK_ON_MS = 60_000;
const patience = { forMs: ASK_ON_MS, lost: (cause: unknown) => cause instanceof RunError && withoutReason(cause.code) };

/** The run of a step whose start was not answered, once its history has one;
 * null when it answers for a minute and has none, so that nothing started. */
async function startedRun(stepId: string, signal?: AbortSignal): Promise<string | null> {
  try {
    return await pollUntilTerminal<string | null>({
      read: async (heard) =>
        (await answer<{ runs: { id: string }[] }>(
          "follow",
          fetch(`/api/operations/runs?subject=${encodeURIComponent(stepId)}&limit=1`, { cache: "no-store", signal: heard }),
        )).runs[0]?.id ?? null,
      done: (found) => found !== null,
      timeoutMs: ASK_ON_MS,
      patience,
      signal,
    });
  } catch (cause) {
    if (cause instanceof PollAbandoned) return null;
    throw cause;
  }
}

export interface AuthorStepPort {
  /** The tool that runs now, by its label; null while none does. */
  running: string | null;
  failure: RunFailure | null;
  clearFailure: () => void;
  author: (args: {
    recipeId: string | null;
    recipe?: RecipeSummary;
    recipeName: string;
    /** The label of the tool, for what is said about its run. */
    tool: string;
    step: AuthoredStep;
    /**
     * Called the moment a recipe exists, before the step is added or run.
     *
     * **A retry after a failed step must not mint a second recipe.** Binding
     * only on success meant a refused parameter, a taken name or a failed run
     * left an orphan behind and the next attempt made another. Found at the
     * cross-model review.
     */
    onRecipe: (recipeId: string) => void;
  }) => Promise<AuthorOutcome | null>;
}

export function useAuthorStep({
  mapId,
  openIn,
  onSettled,
}: {
  mapId: string;
  /** The session the drawer is open in; null while it is closed. */
  openIn: number | null;
  /** Called once the workspace may have moved — a new table, a new layer. */
  onSettled: () => void;
}): AuthorStepPort {
  const [running, setRunning] = useState<string | null>(null);
  const [failure, setFailure] = useState<RunFailure | null>(null);
  const request = useEditorRequest();
  // A run goes on when the panel is closed. An editor that was put away for
  // a newer map takes no layer any more, so nothing is asked for it.
  const signal = useContext(DocumentEditorContext)?.sequence.ended;
  const acceptedBases = useRef(new Map<string, string>());

  // What went wrong stands in the form until the person leaves it. What came
  // while the drawer was closed waits for the next form.
  const seenIn = useRef<number | null>(null);
  useEffect(() => {
    if (seenIn.current !== null) setFailure(null);
    seenIn.current = openIn;
  }, [openIn]);

  const author = useCallback<AuthorStepPort["author"]>(
    async ({ recipeId, recipe, recipeName, tool, step, onRecipe }) => {
      setRunning(tool);
      setFailure(null);
      try {
        // 1. The recipe, if this is the first run of a draft.
        let id = recipeId;
        let revision = recipe?.editRevision ?? (id ? acceptedBases.current.get(id) : undefined);
        const accept = (result: { editRevision?: string }) => {
          if (result.editRevision) {
            revision = result.editRevision;
            if (id) acceptedBases.current.set(id, revision);
          }
        };
        const headers = (initial?: HeadersInit) => revision ? editHeaders({ editRevision: revision }, initial) : new Headers(initial);
        if (id === null) {
          const created = await answer<{ recipe: { id: string; editRevision: string } }>(
            "prepare",
            fetch("/api/recipes", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              // The builder's one-step recipes say so, which is what keeps
              // them off the workflows page.
              body: JSON.stringify({ name: recipeName, origin: "builder" }),
            }),
          );
          id = created.recipe.id;
          accept(created.recipe);
          // Bound here, not at the end: everything after this can fail, and a
          // retry must join the recipe rather than mint another.
          onRecipe(id);
        }

        // 2. The step — after sweeping the bound recipe of any step that
        // never produced output. A ref remembering the failed attempt was
        // not enough: the add-step POST can commit while
        // its response is lost, and a retry would then append beside a
        // step nothing remembers. The server's own state is the memory —
        // an unfinished one-step recipe holds at most one output-less
        // step, and the sweep deletes whatever is there before adding.
        if (recipeId !== null) {
          // This read locates unfinished work. It never replaces the basis
          // captured with the form or returned by our accepted predecessor.
          const listed = await answer<{
            recipes: {
              id: string;
              steps: { id: string; output: unknown | null }[];
            }[];
          }>("prepare", fetch("/api/recipes", { cache: "no-store" }));
          const bound = listed.recipes.find((r) => r.id === id);
          for (const stale of bound?.steps.filter((x) => x.output === null) ?? []) {
            try {
              accept(await answer<{ editRevision?: string }>(
                "prepare",
                fetch(
                  `/api/recipes/${encodeURIComponent(id)}/steps/${encodeURIComponent(stale.id)}`,
                  { method: "DELETE", headers: headers() },
                ),
              ));
            } catch (cause) {
              // Gone already is what the sweep wanted.
              if (!(cause instanceof RunError && cause.code === "not_found")) throw cause;
            }
          }
        }
        // A refusal here — an unknown input, a backward read, a name already
        // taken — is the API's own sentence, shown as it is.
        const addedResult = await answer<{ step: { id: string }; editRevision: string }>(
          "prepare",
          fetch(`/api/recipes/${encodeURIComponent(id)}/steps`, {
            method: "POST",
            headers: headers({ "Content-Type": "application/json" }),
            body: JSON.stringify({
              operation: step.operation,
              parameters: step.parameters,
              ...(step.fromLayerId ? { fromLayerId: step.fromLayerId } : {}),
            }),
          }),
        );
        accept(addedResult);
        const added = addedResult.step;

        // 3. Run it. A step's own run is one of the recipe's runs: its one
        // member's job is the attempt to follow. A start whose answer was
        // lost may have begun all the same, and the step's history knows.
        let jobId: string | null;
        try {
          const { run: accepted } = await answer<{ run: { id: string; members: { jobId: string | null }[] } }>(
            "start",
            fetch(
              `/api/recipes/${encodeURIComponent(id)}/steps/${encodeURIComponent(added.id)}/run`,
              { method: "POST", headers: headers() },
            ),
          );
          jobId = accepted.members[0]?.jobId ?? null;
        } catch (cause) {
          if (!(cause instanceof RunError) || cause.code !== null) throw cause;
          jobId = await startedRun(added.id, signal);
        }
        if (jobId === null) throw new RunError("prepare", null, unexplainedAnswer(504));

        // 4. Wait for a terminal state. The run outlives this request by
        // design, so what happens here is polling, not awaiting.
        const settled = await pollUntilTerminal<RunView>({
          read: async (heard) =>
            (
              await answer<{ run: RunView }>(
                "follow",
                fetch(`/api/operations/runs/${encodeURIComponent(jobId)}`, { signal: heard }),
              )
            ).run,
          done: (run) =>
            run.state === "succeeded" ||
            run.state === "failed" ||
            run.state === "cancelled",
          patience,
          signal,
        });

        if (settled.state === "cancelled") throw new RunError("run", "cancelled", "The run was cancelled.");
        if (settled.state === "failed") throw new RunError("run", settled.error?.code ?? null, settled.error?.message ?? null);
        if (!settled.output) throw new RunError("follow", settled.state, null);
        const output = settled.output;
        const outcome: AuthorOutcome = {
          recipeId: id,
          stepId: added.id,
          output,
          layerId: null,
          layerName: null,
          rows: null,
          geometryType: null,
          spatial: null,
          notice: null,
          end: null,
        };

        // 5. The layer, wherever the layer service accepts the result
        // The *On the map* checkbox is retired: a mappable
        // result becomes a layer in the same gesture, always. **The
        // decision is the server's boundary — the geometry column, not the
        // class**: an empty spatial result types null and is still a layer
        // (the boundary's own rule), so the client offers rather than
        // pre-judging. Nothing that goes wrong from here on erases the
        // dataset that was written, so it is told with the result.
        const heard = settled.warnings?.length ? ` ${settled.warnings.join(" ")}` : "";
        try {
          const table = await pollUntilTerminal<TableListing>({
            read: (inTime) => answer<TableListing>("read", fetch(`/api/tables/${encodeURIComponent(output.name)}`, { signal: inTime })),
            done: () => true,
            patience,
            signal,
          });
          outcome.rows = typeof table.rowCount === "number" ? table.rowCount : null;
          outcome.geometryType = table.geometryType ?? null;
          outcome.spatial = table.geometryColumn !== null;
          if (outcome.spatial) {
            const layer = await answer<{ id: string }>(
              "layer",
              request(`/api/maps/${encodeURIComponent(mapId)}/layers`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                // The output is the runner's own dataset, named as their
                // console names it; the server carries it into the map's home.
                body: JSON.stringify({
                  name: step.displayName,
                  sql: `SELECT * FROM ${tableReference(output.name)}`,
                  writtenIn: { kind: "console" },
                }),
              }),
            );
            outcome.layerId = layer.id;
            outcome.layerName = step.displayName;
            outcome.notice = `“${step.displayName}” is on the map, reading “${output.name}”.${heard}`;
          } else {
            outcome.notice =
              `“${output.name}” has no geometry, so it is a dataset in ` +
              `the workspace. There is nothing to draw; find it under Data.${heard}`;
          }
        } catch (cause) {
          if (!(cause instanceof RunError)) throw cause;
          outcome.end = runEnd(cause, output.name);
        }
        return outcome;
      } catch (cause) {
        if (signal?.aborted) return null;
        const trouble: RunTrouble =
          cause instanceof RunError ? cause
            // Fifteen minutes on, it is still at work.
            : cause instanceof PollAbandoned ? { part: "follow", code: "running", words: null }
              : { part: "prepare", code: null, words: cause instanceof Error ? cause.message : null };
        setFailure({ tool, form: step.form, end: runEnd(trouble, null) });
        return null;
      } finally {
        setRunning(null);
        onSettled();
      }
    },
    [mapId, onSettled, request, signal],
  );

  return { running, failure, clearFailure: useCallback(() => setFailure(null), []), author };
}
