"use client";

import { useEffect, useRef, useState } from "react";
import type { TableListing } from "../api";
import { useSignedInSqlName } from "../sharing/signed-in";
import { invalidateProjects } from "../shell/use-project-name";
import { Button } from "../ui/Button";
import { Dialog } from "../ui/Dialog";
import { ErrorNote } from "../ui/ErrorNote";
import { findLosses, leaveProject, leftNote, lossWords, notLeftWords, sharesOnlyHere, type OwnPage, type ProjectNote } from "./leaving";
import styles from "./ProjectHome.module.css";

/** The question before one leaves a project: what goes, what of one's own
 * stays, and which of one's own maps and workflows lose data. Leaving ends
 * only the reader's own access, so the host reads again instead of changing
 * what it holds. */
export function LeaveProjectDialog({ projectId, projectName, own, tables, onClose, onDone }: {
  projectId: string;
  projectName: string;
  /** The pages that show the reader's own work in the project. */
  own: readonly OwnPage[];
  /** At least the project's datasets, as they were listed. */
  tables: readonly Pick<TableListing, "projectIds" | "owner">[];
  onClose: () => void;
  onDone: (note: ProjectNote) => void;
}) {
  const [busy, setBusy] = useState(false);
  const inFlight = useRef(false);
  const [error, setError] = useState<string | null>(null);
  const losing = useLosses(projectId, tables);
  const leave = async () => {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setError(null);
    const departure = await leaveProject(projectId);
    inFlight.current = false;
    setBusy(false);
    if (departure.is === "left") {
      invalidateProjects();
      onDone(leftNote(projectName, own));
    } else setError(notLeftWords(projectName, departure));
  };
  return (
    <Dialog label="Leave project" className={styles.dialog} onClose={() => { if (!inFlight.current) onClose(); }}>
      <div className={styles.dialogHead}>
        <strong>Leave {projectName}?</strong>
        <small>
          You will no longer see this project or work you could access only through it. Its owner can add you again.
          {own.length > 0 && " What you created here stays yours and stays in the project. You still find it in your own lists."}
          <span className={styles.losing} aria-live="polite" data-losing>
            {losing && (
              <>
                {losing.named ? <b>{losing.who}</b> : losing.who} {losing.rest}
              </>
            )}
          </span>
        </small>
      </div>
      {error && <ErrorNote className={styles.dialogNote} message={error} />}
      <div className={styles.dialogFoot}>
        <Button variant="quiet" onClick={onClose} disabled={busy}>Cancel</Button>
        <Button variant="danger" onClick={() => void leave()} busy={busy}>Leave project</Button>
      </div>
    </Dialog>
  );
}

/** What the reader's own work loses, as it is found out. Asked for only where
 * the project holds data that nothing else shares with them. */
function useLosses(projectId: string, tables: readonly Pick<TableListing, "projectIds" | "owner">[]) {
  const me = useSignedInSqlName();
  const [names, setNames] = useState<string[]>([]);
  const asks = sharesOnlyHere(tables, projectId, me);
  useEffect(() => {
    if (!asks || me === null) return;
    const closed = new AbortController();
    void findLosses(projectId, me, closed.signal, setNames);
    return () => closed.abort();
  }, [asks, projectId, me]);
  return names.length > 0 ? lossWords(names) : null;
}
