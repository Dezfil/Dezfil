"use client";

import { useEffect, useRef } from "react";
import { Button } from "../../ui/Button";
import { EngineWords } from "../../ui/EngineWords";
import { StateNews } from "../../ui/StateCard";
import { MakesLine } from "./MakesLine";
import { RunEndNote } from "./RunEndNote";
import type { RunFailure } from "./use-author-step";
import type { DryRunGate, DryRunPreview } from "./use-dry-run";
import styles from "./RunFoot.module.css";

/** What Run says while a tool runs. */
export const runningWords = (tool: string): string => `Running ${tool}…`;

/**
 * The foot of a tool's form: what the check before Run found, what went
 * wrong with the last run, and Run itself.
 */
export function RunFoot({
  waitingFor,
  complete,
  gate,
  shown,
  running,
  failure,
  form,
  ranBefore = false,
  onStartFresh,
  onRun,
}: {
  /** What the form still needs, as a sentence; null when nothing is absent. */
  waitingFor: string | null;
  /** Whether the form is filled in, so that a check stands for it. */
  complete: boolean;
  gate: DryRunGate;
  /** The answer on screen, which outlives a check that is under way. */
  shown: DryRunPreview | null;
  /** The tool that runs now, by its label. It may be another one than this
   * form's, started before the panel was closed and opened again. */
  running: string | null;
  /** What went wrong with the last run, whichever form asked for it. */
  failure: RunFailure | null;
  /** This form. */
  form: symbol;
  /** It was run as it stands before this page was loaded, and nobody heard
   * what came of it. */
  ranBefore?: boolean;
  /** Empties the form, while it holds something and no tool runs. */
  onStartFresh?: () => void;
  /** Run, with the warnings that stand beside it. */
  onRun: (warnings: string[]) => void;
}) {
  const ready = complete && gate.state === "ready";
  const words = running === null ? "Run" : runningWords(running);
  // A button that is off keeps no focus: after a run it goes back to the
  // button that started it, unless the person has moved on.
  const button = useRef<HTMLButtonElement>(null);
  const pressed = useRef(false);
  useEffect(() => {
    if (running !== null || !pressed.current) return;
    pressed.current = false;
    const holder = document.activeElement;
    if (holder === null || holder === document.body) button.current?.focus({ preventScroll: true });
  }, [running]);
  return (
    <>
      {waitingFor && (
        <p className={styles.waiting} data-form-waiting role="status">
          {waitingFor}
        </p>
      )}

      {/* The gate's answer, where the eye already is before Run. */}
      {complete && gate.state === "checking" && !shown && (
        <p className={styles.waiting} data-dry-checking role="status">
          Checking what this will produce…
        </p>
      )}
      {shown && (
        <p className={styles.dryline} data-dry-run role="status">
          <MakesLine made={shown} />
        </p>
      )}
      {shown?.warnings.map((warning) => (
        <p key={warning} className={styles.warning} data-dry-warning role="status">
          {warning}
        </p>
      ))}
      {gate.state === "refused" && (
        <div className={styles.problem} data-dry-refusal role="alert">
          <EngineWords text={gate.message} />
        </div>
      )}
      {/* Nothing was refused: the check is asked for again by itself. */}
      {gate.state === "unanswered" && (
        <p className={styles.problem} data-dry-unanswered role="alert">
          {gate.message}
        </p>
      )}

      {/* **A refusal renders where the user is looking** — beside
          the action that was refused, with every entered value preserved and
          the same form retryable. */}
      {failure && <RunEndNote end={failure.end} tool={failure.tool} kept={failure.form === form} data-form-error />}

      {ranBefore && running === null && !failure && (
        <p className={styles.warning} data-ran-before>This tool was run before the page was loaded again. Look in the layer list and in Data first: its result may be there already.</p>
      )}

      <StateNews of={running} words={words} />
      <Button
        ref={button}
        variant="primary"
        className={styles.run}
        busy={running !== null}
        disabled={!ready}
        title={running === null ? undefined : words}
        onClick={() => {
          pressed.current = true;
          onRun(shown?.warnings ?? []);
        }}
        data-form-run
      >
        <span className={styles.runWords}>{words}</span>
      </Button>
      {onStartFresh && running === null && (
        <Button variant="quiet" className={styles.fresh} onClick={onStartFresh}>Start fresh</Button>
      )}
    </>
  );
}
