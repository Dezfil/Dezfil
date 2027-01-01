"use client";

import { useEffect, useState } from "react";
import { readApiError } from "../../api";
import { serverUnreachable } from "../../failure-copy";
import { readUntilAnswered } from "../../read-again";

/**
 * The dry run that gates Run.
 *
 * Run is available only for the parameter values represented by the current
 * successful dry run — which is how table-only truth and every assumed-CRS
 * warning are on screen *before* the one committed gesture, and how the
 * probed verbs (the SQL tool above all) can say what they will produce at
 * all. The check writes nothing and mints nothing; the route answers from
 * a bounded describe.
 *
 * **A late answer never replaces a newer form state.** Every request carries
 * the fingerprint of the values it was asked about, and an answer only lands
 * if the fingerprint still matches — so with two deliberately reordered
 * responses, only the one for the current values renders. The
 * in-flight request is also aborted on change, but the fingerprint is the
 * guard the criterion tests; the abort is just economy.
 *
 * **A check that got no answer refused nothing.** It says that the server
 * cannot be reached, or is busy, and asks again by itself. Run stays off
 * until there is an answer. What the server refuses is refused, and is not
 * asked again.
 */

/** The three-case preview, in the server's own vocabulary. */
export interface DryRunPreview {
  rowCount: number;
  /** The rows with a shape. */
  shapeCount: number;
  /** What those are; the class of the dataset may name an empty one too. */
  shapeType: string | null;
  /** `declared` when nobody counted: the numbers are the most there can be. */
  counts: "counted" | "declared";
  geometry: "none" | "undetermined" | "classified";
  geometryType: string | null;
  warnings: string[];
}

export type DryRunGate =
  | { state: "waiting" }
  | { state: "checking" }
  | { state: "ready"; preview: DryRunPreview }
  | { state: "refused"; message: string }
  | { state: "unanswered"; message: string };

export interface DryRunRequest {
  operation: string;
  parameters: Record<string, unknown>;
  /** Where the parameters were written, when not the caller's console: a
   * layer's SQL is its map's, and is carried from there as the run's
   * capture is; a workflow node's are its workflow's, read in its SQL home
   * with its declared outputs as the run reads them. */
  writtenIn?: { kind: "map" | "workflow"; id: string };
}

/** The dry run's request body. */
export function dryRunBody(request: DryRunRequest): string {
  return JSON.stringify({
    operation: request.operation,
    parameters: request.parameters,
    dryRun: true,
    ...(request.writtenIn ? { writtenIn: request.writtenIn } : {}),
  });
}

/** Long enough to swallow per-keystroke churn, short enough that the gate
 * does not read as a dead button while the user reaches for Run. */
const DEBOUNCE_MS = 350;

export function useDryRun(request: DryRunRequest | null): DryRunGate {
  // Keyed by value, not by object identity: the caller rebuilds the request
  // every render, and an effect keyed on the object would re-check on every
  // keystroke elsewhere in the form. The fingerprint IS the request,
  // serialized — the effect reconstructs it rather than holding the object,
  // so there is no ref to fall out of step with the render that asked.
  const fingerprint = request === null ? null : dryRunBody(request);

  const [answer, setAnswer] = useState<{
    for: string;
    gate: DryRunGate;
  } | null>(null);

  useEffect(() => {
    if (fingerprint === null) return;
    const controller = new AbortController();
    const say = (gate: DryRunGate) => { if (!controller.signal.aborted) setAnswer({ for: fingerprint, gate }); };
    const timer = setTimeout(() => {
      const ask = () => fetch("/api/operations/run", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: fingerprint,
        signal: controller.signal,
      });
      void readUntilAnswered<DryRunGate>(ask, {
        signal: controller.signal,
        take: async (response) => {
          if (!response.ok) return { state: "refused", message: await readApiError(response) };
          const body = (await response.json()) as { dryRun: Omit<DryRunPreview, "warnings">; warnings?: string[] };
          return { state: "ready", preview: { ...body.dryRun, warnings: body.warnings ?? [] } };
        },
        unanswered: async (later) => say({ state: "unanswered", message: later ? await readApiError(later) : serverUnreachable("check what this will produce") }),
      }).then(say, () => {
        // The form asks about something else by now.
      });
    }, DEBOUNCE_MS);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [fingerprint]);

  if (fingerprint === null) return { state: "waiting" };
  if (answer === null || answer.for !== fingerprint) return { state: "checking" };
  return answer.gate;
}

/**
 * The steady display (field round): a slider drag fires one re-check per
 * debounce, and a display tied to the gate flashed the row count and the
 * assumed-CRS warning out and in on every notch. The last answer holds on
 * screen while the next one is measured — only Run waits for fresh truth.
 * A changed input drops it rather than showing another table's numbers.
 */
export function useSteadyPreview(gate: DryRunGate, inputs: string): DryRunPreview | null {
  const preview = gate.state === "ready" ? gate.preview : null;
  const [held, setHeld] = useState<{ inputs: string; preview: DryRunPreview } | null>(null);
  if (preview && held?.preview !== preview) setHeld({ inputs, preview });
  else if (held && held.inputs !== inputs) setHeld(null);
  return preview ?? (gate.state === "checking" && held?.inputs === inputs ? held.preview : null);
}
