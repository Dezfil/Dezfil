"use client";
import { useId } from "react";
import { Button } from "../ui/Button";
import { Dialog } from "../ui/Dialog";
import { ErrorNote } from "../ui/ErrorNote";
import home from "../projects/ProjectHome.module.css";

/** The question before a button that ends something, in a window over the
 * cards: it names the person, whose card may be out of sight. A refusal is
 * told here, where it was asked, and the question stays. */
export function PersonQuestion({ title, words, act, danger, busy, problem, onAct, onClose }: {
  title: string; words: string;
  /** What the button says. */
  act: string; danger: boolean; busy: boolean;
  /** Why the server said no to the last try. */
  problem: string | null;
  onAct: () => void; onClose: () => void;
}) {
  const said = useId();
  return <Dialog label={title} describedBy={said} className={home.dialog} onClose={() => { if (!busy) onClose(); }}>
    <div className={home.dialogHead}><strong>{title}</strong><small id={said}>{words}</small></div>
    {problem && <div className={home.dialogNote}><ErrorNote message={problem} /></div>}
    <div className={home.dialogFoot}>
      <Button variant="quiet" disabled={busy} onClick={onClose}>Cancel</Button>
      <Button variant={danger ? "danger" : "primary"} busy={busy} onClick={onAct}>{act}</Button>
    </div>
  </Dialog>;
}
