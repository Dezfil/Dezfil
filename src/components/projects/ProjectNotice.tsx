"use client";

import Link from "next/link";
import { useRef, type Ref, type RefObject } from "react";
import { focusForNow } from "../ui/focus-for-now";
import { IconButton } from "../ui/IconButton";
import { XIcon } from "../ui/icons";
import type { ProjectNote } from "./leaving";
import styles from "./ProjectNotice.module.css";

/** How something about a project went: the host's account of what a closed
 * dialog or the page before can no longer say. */
export function ProjectNotice({ note, act, actRef, landing, onDismiss }: {
  note: ProjectNote;
  /** What can still be done about it here. */
  act?: { label: string; busy: boolean; onClick: () => void };
  /** Its button, for a page that puts the focus there. */
  actRef?: Ref<HTMLButtonElement>;
  /** Where the focus goes on to when the cross that held it is gone. */
  landing: RefObject<HTMLElement | null>;
  onDismiss: () => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  return (
    <div ref={box} className={styles.notice} data-project-notice>
      <p className={styles.text} role="status">
        {note.text}
      </p>
      {note.open && (
        <Link href={note.open.href} className={styles.open}>
          {note.open.label}
        </Link>
      )}
      {act && (
        <button ref={actRef} type="button" className={styles.open} disabled={act.busy} onClick={act.onClick}>
          {act.label}
        </button>
      )}
      <IconButton
        className={styles.dismiss}
        action="Dismiss"
        icon={<XIcon />}
        onClick={() => {
          if (landing.current && box.current?.contains(document.activeElement)) focusForNow(landing.current);
          onDismiss();
        }}
      />
    </div>
  );
}
