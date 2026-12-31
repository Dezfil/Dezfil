"use client";

import { resultKindWord } from "../../geometry-class";
import { counted } from "../../sql/counted";
import type { RunEnd } from "./run-end";
import { RunEndNote } from "./RunEndNote";
import styles from "./SuccessFace.module.css";

/**
 * What a finished run shows: the thing that was made — the layer where one
 * was created, otherwise the dataset — the honest sentence with its
 * warnings, or what went wrong after the dataset was made, and the two ways
 * onward. Long names wrap; nothing here clips
 * mid-word.
 */
export interface RunSuccess {
  /** The served label of the tool that ran — the face header's title. */
  tool: string;
  /** The registered output table. */
  table: string;
  /** The completed table's row count, when it was read. */
  rows: number | null;
  /** Its geometry class; null with `spatial` true is an empty spatial
   * result — undetermined, not table-only. */
  geometryType: string | null;
  /** Null when the table could not be read. */
  spatial: boolean | null;
  /** The created layer's display name; null for a table-only result, a
   * refused layer and one nobody knows of. `end` and the notice say which. */
  layerName: string | null;
  /** The full sentence, as the authoring path wrote it. */
  notice: string | null;
  /** What the check before Run warned of: it is as true of the result. */
  warnings: string[];
  /** What went wrong after the dataset was made. */
  end: RunEnd | null;
}

export function SuccessFace({
  made,
  onRunAnother,
  onDone,
}: {
  made: RunSuccess;
  /** Starts a fresh action — a new invisible recipe, never a second step on
   * this one. */
  onRunAnother: () => void;
  onDone: () => void;
}) {
  return (
    <div className={styles.face} data-success-face>
      <p className={styles.headline}>
        <strong>{made.layerName ?? made.table}</strong>
      </p>
      <p className={styles.table} data-success-facts>
        {made.layerName !== null ? (
          <>
            reading <code>{made.table}</code>
          </>
        ) : (
          <code>{made.table}</code>
        )}
        {made.rows !== null && <> · {counted(made.rows, "row")}</>}
        {made.spatial !== null && (
          <>
            {" · "}
            {resultKindWord(!made.spatial ? "none" : made.geometryType ? "classified" : "undetermined", made.geometryType)}
          </>
        )}
      </p>
      {made.notice && (
        <p className={styles.notice} data-run-notice role="status">
          {made.notice}
        </p>
      )}
      {made.end && <RunEndNote end={made.end} tool={made.tool} />}
      {made.warnings.map((warning) => (
        <p key={warning} className={styles.warning} data-run-warning role="status">
          {warning}
        </p>
      ))}
      <div className={styles.actions}>
        <button
          type="button"
          className={styles.again}
          data-run-another
          onClick={onRunAnother}
        >
          Run another tool
        </button>
        <button
          type="button"
          className={styles.done}
          data-success-done
          onClick={onDone}
        >
          Done
        </button>
      </div>
    </div>
  );
}
