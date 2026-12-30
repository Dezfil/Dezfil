"use client";

import { Button } from "../ui/Button";
import { ErrorNote } from "../ui/ErrorNote";
import { Spinner } from "../Spinner";
import { formatExactTime } from "../when";
import { NamedSentence } from "./NamedSentence";
import { refreshedWords, refreshWords, runningWords } from "./refresh-outcome";
import type { RefreshRun } from "./refresh-runs";
import styles from "./RefreshReport.module.css";

/** The line under a table's name while it is refreshed. The region stands
 * empty the rest of the time, so a screen reader hears what enters it, and
 * hears that the new data is there. */
export function RefreshStatus({ name, run }: { name: string; run: RefreshRun | null }) {
  const done = run?.outcome?.kind === "refreshed";
  const words = run && run.outcome === null ? runningWords(run.together) : null;
  return (
    <div className={styles.status} role="status" data-refresh-status="">
      {words && (
        <p className={styles.running}>
          <Spinner size={14} />
          <span>
            <b><NamedSentence sentence={words.lead} name={name} /></b> {words.rest}
          </span>
        </p>
      )}
      {done && <span className={styles.said}>{refreshedWords(run.together).replace("{name}", name)}</span>}
    </div>
  );
}

/** What came of a refresh that did not go through, and the one thing to do
 * about it. */
export function RefreshNote({ name, run, rereading, onAgain, onReload, onDismiss, onOpen }: {
  name: string;
  run: RefreshRun;
  /** The table is being read again. */
  rereading: boolean;
  onAgain: () => void;
  onReload: () => void;
  onDismiss: () => void;
  onOpen: (path: string) => void;
}) {
  const words = run.outcome && refreshWords(run.outcome, { together: run.together, dataFrom: formatExactTime(run.before.at) });
  if (!words) return null;
  const connection = run.outcome?.kind === "connection_failed" ? run.outcome.connection : null;
  return (
    <ErrorNote
      message={<NamedSentence sentence={words.sentence} name={name} />}
      detail={words.detail}
      onRetry={words.action === "again" ? onAgain : undefined}
      onDismiss={words.action === "back" ? undefined : onDismiss}
      data-refresh-outcome={run.outcome?.kind}
    >
      {words.action === "reload" ? (
        <Button busy={rereading} onClick={onReload}>Reload</Button>
      ) : words.action === "connection" && connection ? (
        <Button onClick={() => onOpen(`/connections/${connection.id}`)}>Open connection</Button>
      ) : words.action === "back" ? (
        <Button onClick={() => onOpen("/data")}>Back to Data</Button>
      ) : null}
    </ErrorNote>
  );
}
