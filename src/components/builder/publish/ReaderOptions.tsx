"use client";

import { useId } from "react";
import { Checkbox } from "@/components/ui/Field";
import { ALWAYS_ON, ALWAYS_ON_LINE, CONTROL_ROWS, NEXT_LOAD_LINE, OPENS_WITH_TOOLTIPS, type Picked, type ReaderChoices } from "./reader-options";
import styles from "./PublishPopover.module.css";

/**
 * How the page opens and what readers can do, as the publish panel draws it for
 * a draft and for a published map. It keeps nothing: whoever has the choices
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
      <Either
        label="Opens in"
        first="Light"
        second="Dark"
        isFirst={value.theme === "light"}
        locked={locked}
        onPick={(light) => onChange({ theme: light ? "light" : "dark" })}
      />
      <Either
        label="Tooltips"
        first="On"
        second="Off"
        isFirst={value.viewerControls[OPENS_WITH_TOOLTIPS]}
        locked={locked}
        onPick={(on) => onChange({ viewerControls: { ...value.viewerControls, [OPENS_WITH_TOOLTIPS]: on } })}
      />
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

/** One of two, side by side, by its name. */
function Either({ label, first, second, isFirst, locked, onPick }: {
  label: string;
  first: string;
  second: string;
  isFirst: boolean;
  locked: boolean;
  onPick: (first: boolean) => void;
}) {
  return (
    <div className={styles.readerRow}>
      <span className={styles.readerLabel}>{label}</span>
      <div className={styles.modes} role="group" aria-label={label}>
        {[true, false].map((one) => (
          <button key={String(one)} type="button" className={styles.mode} aria-pressed={isFirst === one} disabled={locked} onClick={() => onPick(one)}>
            {one ? first : second}
          </button>
        ))}
      </div>
    </div>
  );
}
