"use client";

import { useEffect, useRef, useState } from "react";
import type { TableReader, TableReaders, UnreadDocument } from "@/lib/table-readers";
import { formatCount, readApiError } from "./api";
import { counted } from "@/lib/counted";
import { serverUnreachable } from "./failure-copy";
import { IconMap, IconWorkflow } from "./gallery-icons";
import { PublishedChip } from "./PublishChip";
import home from "./projects/ProjectHome.module.css";
import { Button } from "./ui/Button";
import { Dialog } from "./ui/Dialog";
import { ErrorNote } from "./ui/ErrorNote";
import styles from "./DeleteTableDialog.module.css";

/** The table a delete was opened for, as its opener knew it. */
export type DeletableTable = { id: string; name: string; rowCount: number };

/** What reads the table, as far as the check has got. An answer carries the
 * table it is for, so one that arrives for another table never shows. */
type Check =
  | { for: string; state: "answered"; readers: TableReader[]; unlisted: number; complete: boolean; unread: UnreadDocument[] }
  | { for: string; state: "failed" }
  /** Another window deleted it meanwhile. */
  | { for: string; state: "gone" };

/** The server has no such table for this person any more. */
class Gone extends Error {}

/**
 * Deleting a table, after saying what reads it.
 *
 * The opener passes the table's identifier, name and row count, so the
 * opening sentence stands even when the check fails. The check and the
 * delete both address the table by that identifier: a table replaced by a
 * new one of the same name is gone for this dialog, never swapped for the
 * newcomer. Each opening is its own request, aborted when the dialog closes.
 *
 * The dialog takes a list that could not be completed, since the readers it
 * does name are the reason to think twice, and says that it may be incomplete.
 * A check that fails leaves Delete table available: the owner can still
 * decide. A table that is gone already is said to be, and leaving the dialog
 * then ends as a delete does: the opener's list no longer shows it.
 */
export function DeleteTableDialog({
  table,
  onClose,
  onDeleted,
}: {
  table: DeletableTable;
  onClose: () => void;
  /** The table is gone; the opener does what follows a delete. */
  onDeleted: () => void;
}) {
  const { id } = table;
  const [check, setCheck] = useState<Check | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inFlight = useRef(false);

  useEffect(() => {
    const controller = new AbortController();
    readReaders(id, controller.signal).then(
      ({ readers, unlisted, complete = true, unread = [] }) => setCheck({ for: id, state: "answered", readers, unlisted, complete, unread }),
      (cause) => {
        if (!controller.signal.aborted) setCheck({ for: id, state: cause instanceof Gone ? "gone" : "failed" });
      },
    );
    return () => controller.abort();
  }, [id]);

  const current = check?.for === id ? check : null;

  const remove = async () => {
    if (inFlight.current || !current) return;
    inFlight.current = true;
    setBusy(true);
    setError(null);
    try {
      const response = await fetch(`/api/tables/${encodeURIComponent(id)}`, { method: "DELETE" });
      if (response.status === 404) throw new Gone();
      if (!response.ok) throw new Error(await readApiError(response));
    } catch (cause) {
      inFlight.current = false;
      setBusy(false);
      if (cause instanceof Gone) {
        setCheck({ for: id, state: "gone" });
        return;
      }
      setError(cause instanceof TypeError ? serverUnreachable("delete the table") : cause instanceof Error ? cause.message : "The table couldn't be deleted.");
      return;
    }
    // Still in flight until the opener moves on: the dialog may outlive the
    // delete by a navigation, and a second press must not send another.
    onDeleted();
  };

  if (current?.state === "gone") {
    return (
      <Dialog label={`${table.name} is already gone`} className={styles.dialog} data-delete-table={id} onClose={onDeleted}>
        <div className={home.dialogHead}>
          <strong>{table.name} is already gone</strong>
        </div>
        <div className={styles.body}>
          <p role="status">The table was deleted before, for example in another window. There is nothing left to delete.</p>
        </div>
        <div className={home.dialogFoot}>
          <Button variant="primary" onClick={onDeleted}>
            Close
          </Button>
        </div>
      </Dialog>
    );
  }

  return (
    <Dialog
      label={`Delete ${table.name}`}
      className={styles.dialog}
      data-delete-table={id}
      onClose={() => {
        if (!inFlight.current) onClose();
      }}
    >
      <div className={home.dialogHead}>
        <strong>Delete {table.name}?</strong>
      </div>
      <div className={styles.body}>
        <p>
          This deletes the table and its {counted(table.rowCount, "row")}.
          {current?.state === "answered" && current.readers.length > 0 && " These read from it and will stop working:"}
          {current?.state === "answered" && current.readers.length === 0 && current.unlisted === 0 &&
            (current.complete ? " No map layer or workflow step reads from it." : " No map layer or workflow step that reads from it was found.")}
        </p>
        {!current && <p role="status">Checking what reads it…</p>}
        {current?.state === "failed" && <ErrorNote tone="warn" message="Couldn't check what reads this table." />}
        {current?.state === "answered" && <Readers readers={current.readers} unlisted={current.unlisted} />}
        {current?.state === "answered" && !current.complete && (
          <ErrorNote tone="warn" message={incompleteLine(current.readers.length + current.unlisted > 0, current.unread)} />
        )}
        {error && <ErrorNote message={error} />}
      </div>
      <div className={home.dialogFoot}>
        <Button variant="quiet" disabled={busy} onClick={onClose}>
          Cancel
        </Button>
        <Button variant="danger" disabled={!current} busy={busy} onClick={() => void remove()}>
          Delete table
        </Button>
      </div>
    </Dialog>
  );
}

function Readers({ readers, unlisted }: { readers: TableReader[]; unlisted: number }) {
  const published = readers.some((reader) => reader.kind === "layer" && reader.map.published);
  return (
    <>
      {readers.length > 0 && (
        <ul className={styles.readers} data-table-readers>
          {readers.map((reader) => (
            <li key={reader.kind === "layer" ? reader.layer.id : reader.step.id} className={styles.reader}>
              <span className={styles.icon} aria-hidden="true">
                {reader.kind === "layer" ? <IconMap /> : <IconWorkflow />}
              </span>
              <span className={styles.text}>
                <span className={styles.name}>{reader.kind === "layer" ? reader.map.name : reader.workflow.name}</span>
                <span className={styles.what}>
                  {reader.kind === "layer"
                    ? `Layer “${reader.layer.name}”`
                    : `Step ${reader.step.position} · ${reader.step.label}`}
                </span>
              </span>
              {reader.kind === "layer" && reader.map.published && (
                <PublishedChip />
              )}
            </li>
          ))}
        </ul>
      )}
      {unlisted > 0 && <p>And {formatCount(unlisted)} more in maps or workflows you can&apos;t open.</p>}
      {published && <p className={styles.consequence}>Published maps in this list can break for their readers.</p>}
    </>
  );
}

/** What the list lacks, naming the queries the person can go and finish. */
function incompleteLine(listed: boolean, unread: UnreadDocument[]): string {
  const what = `This ${listed ? "list" : "check"} may be incomplete.`;
  if (unread.length === 0) return `${what} Not every query in the maps and workflows could be read.`;
  const names = unread.map((one) => `the ${one.kind} “${one.name}”`);
  const where = names.length === 1 ? names[0] : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
  return `${what} ${names.length === 1 ? "A query" : "Queries"} in ${where} could not be read.`;
}

async function readReaders(id: string, signal: AbortSignal): Promise<TableReaders> {
  const response = await fetch(`/api/tables/${encodeURIComponent(id)}/readers?allowIncomplete=true`, { signal });
  if (response.status === 404) throw new Gone();
  if (!response.ok) throw new Error(await readApiError(response));
  const answer = (await response.json()) as TableReaders;
  if (answer.table?.id !== id) throw new Error("The answer is for another table.");
  return answer;
}
