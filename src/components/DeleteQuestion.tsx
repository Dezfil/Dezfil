"use client";

import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { readApiError } from "./api";
import { serverUnreachable } from "./failure-copy";
import home from "./projects/ProjectHome.module.css";
import { Button } from "./ui/Button";
import { Dialog } from "./ui/Dialog";
import { ErrorNote } from "./ui/ErrorNote";

/**
 * The question before a workflow or a project is deleted, in the shape the
 * ones for a map and a table have: what goes and what stays, Cancel, and one
 * red button. Escape and Cancel take it back. A refusal keeps the question
 * and says why.
 */
export function DeleteQuestion({ name, what, remove, onClose, onDeleted, children }: {
  name: string;
  what: "workflow" | "project";
  /** Asks the server; the answer is read here. */
  remove: () => Promise<Response>;
  onClose: () => void;
  /** It is gone; the opener does what follows. */
  onDeleted: () => void;
  /** What it costs and what stays. */
  children: ReactNode;
}) {
  const said = useId();
  const [busy, setBusy] = useState(false);
  const [refusal, setRefusal] = useState<string | null>(null);
  const inFlight = useRef(false);
  const open = useRef(false);
  useEffect(() => {
    open.current = true;
    return () => { open.current = false; };
  }, []);

  const press = async () => {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setRefusal(null);
    const why = await remove().then(
      (response) => (response.ok ? null : readApiError(response)),
      () => serverUnreachable(`delete the ${what}`),
    );
    // Put away meanwhile, by leaving the page: nothing follows here.
    if (!open.current) return;
    // Still in flight until the opener moves on: a second press must not send another.
    if (why === null) return onDeleted();
    inFlight.current = false;
    setBusy(false);
    setRefusal(why);
  };

  return (
    <Dialog
      label={`Delete ${name}`}
      describedBy={said}
      className={home.dialog}
      onClose={() => {
        if (!inFlight.current) onClose();
      }}
    >
      <div className={home.dialogHead}>
        <strong>Delete {name}?</strong>
        <small id={said}>{children}</small>
      </div>
      {refusal && <ErrorNote className={home.dialogNote} message={refusal} />}
      <div className={home.dialogFoot}>
        <Button variant="quiet" onClick={onClose} disabled={busy}>Cancel</Button>
        <Button variant="danger" onClick={() => void press()} busy={busy}>Delete {what}</Button>
      </div>
    </Dialog>
  );
}
