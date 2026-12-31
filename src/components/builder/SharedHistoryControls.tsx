"use client";
import { useSignedInSqlName } from "../sharing/signed-in";
import { historyControl, pressable, type Drawing, type HistoryOff, type SharedHistory } from "./shared-history";
import { IconButton } from "../ui/IconButton";
import { UndoIcon, RedoIcon } from "../ui/icons";
import styles from "./MapBuilder.module.css";

const SHORTCUT = { undo: "⌘Z / Ctrl+Z", redo: "⇧⌘Z / Ctrl+Y" } as const;

export function SharedHistoryControls({ history, onUndo, onRedo, saving = false, off = null, drawing = null }: {
  history: SharedHistory;
  onUndo: () => void;
  onRedo: () => void;
  /** A save is on its way. */
  saving?: boolean;
  drawing?: Drawing;
  /** Why neither works on this page now, when that is so. */
  off?: HistoryOff | null;
}) {
  const me = useSignedInSqlName();
  return <span className={styles.historyPair}>{(["undo", "redo"] as const).map(direction => {
    const control = historyControl(history, direction, { me, off, saving, drawing });
    return <IconButton key={direction}
      className={`${styles.chromeBtn} ${styles.iconBtn}`} tone="chrome" hint action={control.action} {...pressable(control)}
      shortcut={control.offered ? SHORTCUT[direction] : undefined}
      icon={direction === "undo" ? <UndoIcon /> : <RedoIcon />}
      onClick={direction === "undo" ? onUndo : onRedo} />;
  })}</span>;
}
