"use client";
import type { ReactNode, Ref } from "react";
import { Button } from "@/components/ui/Button";
import { FieldLabel, FieldMessage } from "@/components/ui/Field";
import type { SaveUnit, UnitSnapshot } from "./save-unit";
import styles from "./SettingsCard.module.css";

/**
 * The pieces every Settings card is drawn from: the card with its head,
 * the label-above field, the quiet Saved by a field, what is wrong under
 * one, the quiet note, and the Save line that shows only while typed text
 * waits.
 */

export function SettingsCard({ id, title, count, headingId, head, ref, children }: {
  id?: string;
  title: string;
  /** Quiet words after the title: what the card's rows add up to. */
  count?: string;
  headingId: string;
  /** Quiet actions at the head's right. */
  head?: ReactNode;
  ref?: Ref<HTMLElement>;
  children: ReactNode;
}) {
  return <section ref={ref} id={id} className={styles.card} aria-labelledby={headingId}>
    <div className={styles.head}>
      <h2 id={headingId} tabIndex={-1}>{title}{count && <span className={styles.count}>{count}</span>}</h2>
      {head}
    </div>
    {children}
  </section>;
}

/** A column of a card's parts. */
export function CardStack({ children }: { children: ReactNode }) {
  return <div className={styles.stack}>{children}</div>;
}

/** The label above its field, the Saved mark beside the label (outside it,
 * so the field's name never changes), what is wrong and a rule under it.
 * What is wrong was found on a press, so it is announced at once. */
export function LabelledField({ id, label, inputId, saved, error, errorId, rule, ruleId, children }: {
  id?: string;
  label: ReactNode;
  inputId: string;
  saved?: boolean;
  error?: string | null;
  errorId?: string;
  rule?: ReactNode;
  ruleId?: string;
  children: ReactNode;
}) {
  return <div className={styles.field} id={id}>
    <div className={styles.fieldHead}>
      <FieldLabel htmlFor={inputId}>{label}</FieldLabel>
      {saved && <SavedMark />}
    </div>
    {children}
    {error && <FieldMessage id={errorId ?? `${inputId}-error`} className={styles.fieldError}>{error}</FieldMessage>}
    {rule && <p id={ruleId} className={styles.note}>{rule}</p>}
  </div>;
}

export function SavedMark({ text = "Saved" }: { text?: string }) {
  return <span className={styles.saved} role="status">{text}</span>;
}

export function Note({ id, children }: { id?: string; children: ReactNode }) {
  return <p id={id} className={styles.note}>{children}</p>;
}

/** A row of a card's buttons. */
export function CardActions({ children }: { children: ReactNode }) {
  return <div className={styles.actions}>{children}</div>;
}

/** Save and Cancel, drawn only while the card's typed text differs from
 * what was saved. Save submits the card's form. */
export function SaveLine({ busy, onCancel }: { busy: boolean; onCancel: () => void }) {
  return <div className={styles.saveLine}>
    <Button type="submit" variant="primary" busy={busy}>Save</Button>
    <Button variant="quiet" disabled={busy} onClick={onCancel}>Cancel</Button>
  </div>;
}

/** The head's quiet action: Reset to defaults while a kept value differs
 * from its default, then Undo for a few seconds, held while focus or the
 * pointer is on it. The slot never makes the head taller. Its name leads
 * with the words it shows and ends with the card's title, so the cards
 * of one tab are told apart. */
export function ResetSlot({ unit, card, onReset }: {
  unit: SaveUnit;
  card: UnitSnapshot;
  /** Told as the card's Reset is pressed, before its write. */
  onReset?: () => void;
}) {
  if (card.slot === "reset") {
    return <span className={styles.slot}>
      <Button variant="quiet" data-unit-slot="reset" aria-label={`Reset to defaults: ${unit.title}`} onClick={() => { onReset?.(); unit.reset(); }}>Reset to defaults</Button>
    </span>;
  }
  if (card.slot === "undo") {
    return <span className={styles.slot}>
      <Button variant="quiet" data-unit-slot="undo" aria-label={`Undo reset to defaults: ${unit.title}`} data-leaving={card.undoLeaving || undefined} onClick={() => unit.undo()}
        onFocus={() => unit.holdUndo("focus", true)} onBlur={() => unit.holdUndo("focus", false)}
        onPointerEnter={() => unit.holdUndo("pointer", true)} onPointerLeave={() => unit.holdUndo("pointer", false)}>Undo</Button>
    </span>;
  }
  return null;
}

/** The class a card's form takes: its parts in a column. */
export const cardFormClass = styles.stack;
