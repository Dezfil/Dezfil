"use client";

import { useId, useState } from "react";
import type { SizeScale } from "@/lib/style/style";
import type { LayerField } from "@/lib/layer-service";
import { enterLeaves } from "../../ui/enter-leaves";
import { FieldMessage, NumberInput, Select, fieldError } from "../../ui/Field";
import { wholeOf } from "../../ui/take-back";
import { SliderRow } from "./rows";
import { useSliderInteraction } from "./use-slider-interaction";
import { UnsavedField, useLayerPart, useSentSetting } from "../unsaved/marks";
import styles from "../StylePanel.module.css";

type Range = [number, number];
/** What stands in one end and is not saved: while it is typed, and after it
 * was left with a size refused. `over` is the size it was typed over. */
interface Typed { readonly text: string; readonly over: number; readonly left: boolean }
type Ends = readonly [Typed | null, Typed | null];
const NOTHING: Ends = [null, null];
const same = (a: Range, b: Range) => a.join(" ") === b.join(" ");
const isNumber = (text: string) => text.trim() !== "" && Number.isFinite(Number(text));

/**
 * One size channel: a fixed value, or an attribute driving it between a
 * min→max pixel range. The domain resolves server-side when the attribute
 * is picked; range edits keep the resolved domain. What is typed in an end is
 * drawn with each letter and saved as the field is left. A size that does not
 * fit is taken neither as it is nor as the nearest one, and moves no other
 * end: the map is as it was before the typing, and once the field is left the
 * reason stands under it. It is taken along with the next size of the other
 * end that makes room for it.
 */
export function SizeControl({
  label,
  field,
  fixed,
  fixedMin,
  fixedMax,
  fixedStep,
  rangeCap,
  scale,
  fields,
  disabled,
  defaultRange,
  resolveScale,
  onFixed,
  onFixedPreview,
  onFixedCommit,
  onScale,
  onScalePreview,
  onScaleCommit,
}: {
  label: string;
  /** Where the fixed size is stored, and where the one by data. */
  field: readonly [string, string];
  fixed: number;
  fixedMin: number;
  fixedMax: number;
  fixedStep: number;
  /** Upper bound of the range inputs (px) — a practical UI cap. */
  rangeCap: number;
  scale?: SizeScale;
  fields: LayerField[];
  disabled: boolean;
  defaultRange: [number, number];
  resolveScale: (
    attribute: string,
    range: [number, number],
  ) => Promise<SizeScale | null>;
  onFixed: (v: number) => void;
  onFixedPreview?: (v: number) => void;
  onFixedCommit?: (v: number) => Promise<boolean>;
  onScale: (s: SizeScale) => void;
  onScalePreview?: (s: SizeScale) => void;
  onScaleCommit?: (s: SizeScale) => Promise<boolean>;
}) {
  const changeAttribute = (value: string) => {
    if (value === "none") {
      onFixed(fixed);
      return;
    }
    void resolveScale(value, scale?.range ?? defaultRange).then(
      (s) => s && onScale(s),
    );
  };

  const by = (range: Range) => ({ ...scale!, range });
  const inForce: Range = scale?.range ?? defaultRange;
  const draws = !!onScalePreview && !!onScaleCommit;
  const { shown, preview, finish, takeBack } = useSliderInteraction<Range>({
    value: inForce,
    onChange: (range) => onScale(by(range)),
    onPreview: onScalePreview && ((range) => onScalePreview(by(range))),
    onCommit: onScaleCommit && ((range) => onScaleCommit(by(range))),
  });

  const messageId = useId();
  const [typed, setTyped] = useState(NOTHING);
  const each = (of: (one: Typed | null, end: 0 | 1) => Typed | null): Ends => [of(typed[0], 0), of(typed[1], 1)];
  // What Escape gave back, until the field is left: a range that was refused
  // is still the one in force then.
  const [givenBack, setGivenBack] = useState<Range | null>(null);
  const [known, setKnown] = useState(inForce);
  if (!same(known, inForce)) {
    setKnown(inForce);
    setGivenBack(null);
    // A refused size stays for as long as the one it was typed over does.
    setTyped(each((one, end) => (one?.left && one.over !== inForce[end] ? null : one)));
  }
  const before = givenBack ?? inForce;
  /** Why a size that was left is not taken, beside the other end as it is. */
  const problem = (end: 0 | 1, size: number, [low, high]: Range): string => {
    if (size < 0) return "A size cannot be below 0 px. Type a larger size.";
    if (size > rangeCap) return `A size cannot be above ${rangeCap} px. Type a smaller size.`;
    if (end === 0 && size > high) return `The minimum is above the maximum, ${high} px. Type a smaller size.`;
    if (end === 1 && size < low) return `The maximum is below the minimum, ${low} px. Type a larger size.`;
    // Somebody else's change made room for it, and theirs is not the hand
    // that takes it.
    return `${size} px fits now. Press Enter in the box to use it.`;
  };
  const sizeIn = (text: string | undefined) => (text !== undefined && isNumber(text) && Number(text) >= 0 && Number(text) <= rangeCap ? Number(text) : null);
  /** The range with a typed end where it fits: with the other one that was
   * refused, where there is room for both, or beside the one from before the
   * typing. Else as it was before. */
  const taken = (end: 0 | 1, text: string): Range => {
    const own = sizeIn(text);
    if (own === null) return before;
    for (const other of [sizeIn(typed[1 - end]?.text), before[1 - end]]) {
      const next: Range = end === 0 ? [own, other ?? -1] : [other ?? Infinity, own];
      if (next[0] <= next[1]) return next;
    }
    return before;
  };
  /** The map draws this range; the one in force needs no saving. */
  const draw = (next: Range) => {
    if (!same(next, shown)) (same(next, inForce) ? takeBack : preview)(next);
  };
  const typeEnd = (end: 0 | 1, text: string) => {
    if (!scale) return;
    setTyped(each((one, side) => (side === end ? { text, over: inForce[end], left: false } : one)));
    if (draws) draw(taken(end, text));
  };
  const leaveEnd = (end: 0 | 1) => {
    const own = typed[end];
    if (own) {
      const next = taken(end, own.text);
      draw(next);
      setTyped(each((one, side) => (one && isNumber(one.text) && Number(one.text) !== next[side] ? { ...one, left: true } : null)));
    }
    setGivenBack(null);
    void finish();
  };
  const giveBack = (range: Range) => {
    setTyped(NOTHING);
    setGivenBack(same(range, inForce) ? null : range);
    draw(range);
  };
  const sent = useSentSetting<SizeScale>(field[1]), part = useLayerPart(`${field[1]}.range`);
  // The other end is the one in force, also where it was changed meanwhile.
  const typing = typed.findIndex((one) => one && !one.left) as -1 | 0 | 1;
  const range = typing === -1 ? shown : taken(typing, typed[typing]!.text);
  // What is typed counts as a change, also where the map does not draw it.
  const now = range.map((size, end) => { const text = typed[end]?.text; return text === undefined ? size : isNumber(text) ? Number(text) : text; });
  const refusal = (end: 0 | 1) => {
    const one = typed[end];
    return one?.left && Number(one.text) !== range[end] ? problem(end, Number(one.text), range) : null;
  };
  // Escape gives both ends back, as they were sent last.
  const both = wholeOf<(number | string)[]>(now, (range) => giveBack(range as Range),
    sent && sent.attribute === scale?.attribute ? sent.range : inForce);
  const endBox = (end: 0 | 1) => (
    <NumberInput
      tier="place"
      className={styles.num}
      min={0}
      max={rangeCap}
      step={fixedStep}
      value={typed[end]?.text ?? range[end]}
      whole={both}
      part={part}
      disabled={disabled}
      aria-label={`${label} ${end === 0 ? "minimum" : "maximum"}`}
      {...fieldError(refusal(end), `${messageId}${end}`)}
      onChange={(e) => typeEnd(end, e.target.value)}
      onBlur={() => leaveEnd(end)}
      onKeyDown={enterLeaves}
    />
  );

  // The size itself leads: the slider — or, when a field drives it, the
  // pixel range — under the channel's own name; the fixed-vs-field
  // choice reads as a plain "Scale by" row beneath.
  return (
    <>
      {scale ? (
        <div className={styles.row}>
          <span className={styles.rowLabel}>{label}<UnsavedField field={field} /></span>
          {endBox(0)}
          <span className={styles.rangeSep}>–</span>
          {endBox(1)}
          <span className={styles.rowValue}>px</span>
        </div>
      ) : (
        <SliderRow
          label={label}
          field={field}
          value={fixed}
          min={fixedMin}
          max={fixedMax}
          step={fixedStep}
          onChange={onFixed}
          onPreview={onFixedPreview}
          onCommit={onFixedCommit}
        />
      )}
      <FieldMessage id={`${messageId}0`} polite>{refusal(0)}</FieldMessage>
      <FieldMessage id={`${messageId}1`} polite>{refusal(1)}</FieldMessage>
      <div className={styles.row}>
        <span className={styles.rowLabel}>Scale by</span>
        <Select
          tier="place"
          className={styles.select}
          value={scale?.attribute ?? "none"}
          disabled={disabled}
          aria-label={`${label} scale attribute`}
          onChange={(e) => changeAttribute(e.target.value)}
        >
          <option value="none">None</option>
          {fields.map((f) => (
            <option key={f.name} value={f.name}>
              {f.name}
            </option>
          ))}
        </Select>
      </div>
    </>
  );
}
