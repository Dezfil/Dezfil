"use client";

import { useId } from "react";
import { Checkbox } from "@/components/ui/Field";
import { ALWAYS_ON, ALWAYS_ON_LINE, CONTROL_ROWS, NEXT_LOAD_LINE, type Picked, type ReaderChoices } from "./reader-options";
import styles from "./PublishPopover.module.css";

/**
 * "Opens in" and what readers can do, as the publish panel draws them for a
 * draft and for a published map. It keeps nothing: whoever has the choices
 * hands them in and is told of each change.
 */
export function ReaderOptions({ value, locked, why, live = false, onChange }: {
  value: ReaderChoices;
  /** Shown, not changed: not this person's to choose, or on its way. */
  locked: boolean;
  /** Why they are not this person's to choose. */
  why?: string | null;
  /** The map is published, so a change reaches people who have it open. */
  live?: boolean;
  onChange: (change: Picked) => void;
}) {
  const canId = useId(), lineId = useId();
  return (
    <div className={styles.reader} title={why ?? undefined}>
      <div className={styles.readerRow}>
        <span className={styles.readerLabel}>Opens in</span>
        <div className={styles.modes} role="group" aria-label="Opens in">
          {(["light", "dark"] as const).map((mode) => (
            <button
              key={mode}
              type="button"
              className={styles.mode}
              aria-pressed={value.theme === mode}
              disabled={locked}
              onClick={() => onChange({ theme: mode })}
            >
              {mode === "light" ? "Light" : "Dark"}
            </button>
          ))}
        </div>
      </div>
      <span id={canId} className={styles.readerLabel}>Readers can</span>
      <div className={styles.controlList} role="group" aria-labelledby={canId} aria-describedby={lineId}>
        {ALWAYS_ON.map((label) => (
          <Checkbox key={label} className={styles.controlRow} label={label} checked disabled onChange={() => {}} />
        ))}
        {CONTROL_ROWS.map(({ key, label }) => (
          <Checkbox
            key={key}
            className={styles.controlRow}
            label={label}
            checked={value.viewerControls[key]}
            disabled={locked}
            onChange={(e) => onChange({ viewerControls: { ...value.viewerControls, [key]: e.currentTarget.checked } })}
          />
        ))}
      </div>
      <p id={lineId} className={styles.readerNote}>{ALWAYS_ON_LINE}</p>
      {live && <p className={styles.readerNote}>{NEXT_LOAD_LINE}</p>}
    </div>
  );
}
