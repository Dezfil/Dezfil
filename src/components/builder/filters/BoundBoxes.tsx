"use client";

import { useId } from "react";
import { FieldMessage, TextInput, fieldError } from "../../ui/Field";
import styles from "../FilterSection.module.css";

/** The two ends of a range, in the order they are typed. */
export type Side = 0 | 1;
/** What was typed into one end and cannot be taken, with the reason. */
export type Refused = { side: Side; words: string } | null;

/**
 * What contradicts itself in a typed range, said of the end just left, or
 * null. An end left open stands at the data's own edge, which is what its
 * empty box shows.
 */
export function outOfOrder(low: number, high: number, side: Side, words: { low: string; high: string }): Refused {
  if (low <= high) return null;
  return { side, words: side === 0 ? words.low : words.high };
}

/** The two boxes under a filter's brush. A refused text stays in its box with
 * the reason under it, and the filter stays as it was. */
export function BoundBoxes({
  type,
  texts,
  accepted,
  hints,
  inFull,
  names,
  part,
  refused,
  onEnter,
  onText,
  onTakeBack,
  onCommit,
}: {
  type: "number" | "text";
  texts: readonly [string, string];
  /** The bounds as they were accepted last, for Escape. */
  accepted: readonly [string, string];
  hints: readonly [string, string];
  /** On hover, what an empty box's hint stands for, where that is too long for
   * the box. */
  inFull?: readonly (string | undefined)[];
  names: readonly [string, string];
  /** Which part of the map the filter is, for a page that others change too. */
  part?: string;
  refused: Refused;
  onEnter: (side: Side, text: string) => void;
  onText: (side: Side, text: string) => void;
  onTakeBack: (side: Side, old: string) => void;
  /** Left, or Enter pressed. */
  onCommit: (side: Side) => void;
}) {
  const messageId = useId();
  const box = (side: Side) => (
    <TextInput
      tier="place"
      className={styles.bound}
      type={type}
      value={texts[side]}
      accepted={accepted[side]}
      placeholder={hints[side]}
      title={texts[side] === "" ? inFull?.[side] : undefined}
      aria-label={names[side]}
      part={part}
      {...fieldError(refused?.side === side && refused.words, messageId)}
      onFocus={(e) => onEnter(side, e.currentTarget.value)}
      onChange={(e) => onText(side, e.target.value)}
      onTakeBack={(old) => onTakeBack(side, old)}
      onBlur={() => onCommit(side)}
      onKeyDown={(e) => {
        if (e.key === "Enter") e.currentTarget.blur();
      }}
    />
  );
  return (
    <div>
      <div className={styles.range}>
        {box(0)}
        <span className={styles.to}>–</span>
        {box(1)}
      </div>
      <FieldMessage id={messageId} polite>{refused?.words}</FieldMessage>
    </div>
  );
}
