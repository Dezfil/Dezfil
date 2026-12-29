"use client";

import { useEffect, useRef } from "react";
import { Button } from "../ui/Button";
import { Select } from "../ui/Field";
import type { ProjectPersonWire } from "./people";
import { handOverWords } from "./share-model";
import styles from "./ShareDialog.module.css";

/** Making somebody else the project's owner, in the share dialog's list: who,
 * what they can do then and what the reader gives up. Opened from a person's
 * menu further down the list, it takes the focus, which also brings it into
 * view. */
export function HandOver({
  recipient,
  eligible,
  busy,
  onPick,
  onCancel,
  onConfirm,
}: {
  recipient: ProjectPersonWire;
  /** The people it can go to: active ones. */
  eligible: readonly ProjectPersonWire[];
  busy: boolean;
  onPick: (sqlName: string) => void;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const picker = useRef<HTMLSelectElement>(null);
  useEffect(() => picker.current?.focus(), []);
  const words = handOverWords(recipient.name);
  return (
    <div className={styles.handOver} data-hand-over>
      <div className={styles.handOverLine}>
        Make
        <Select
          ref={picker}
          className={styles.recipient}
          aria-label="New owner"
          value={recipient.sqlName}
          disabled={busy}
          onChange={(e) => onPick(e.target.value)}
        >
          {eligible.map((p) => (
            <option key={p.sqlName} value={p.sqlName}>
              {p.name}
            </option>
          ))}
        </Select>
        the owner
      </div>
      <p>{words.does}</p>
      <div className={styles.handOverActs}>
        <Button variant="quiet" onClick={onCancel} disabled={busy}>
          Cancel
        </Button>
        <Button variant="primary" className={styles.handOverBtn} busy={busy} onClick={onConfirm} data-hand-over-confirm>
          <span title={words.button}>{words.button}</span>
        </Button>
      </div>
    </div>
  );
}
