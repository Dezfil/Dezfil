"use client";

import { useId, useState } from "react";
import type { SizeScale } from "@/lib/style/style";
import type { LayerField } from "@/lib/layer-service";
import { FieldMessage, NumberInput, Select, fieldError } from "../../ui/Field";
import { wholeOf } from "../../ui/take-back";
import { SliderRow } from "./rows";
import { useSliderInteraction } from "./use-slider-interaction";
import { UnsavedField, useAcceptedSetting, useLayerPart } from "../unsaved/marks";
import styles from "../StylePanel.module.css";

type Range = [number, number];
const same = (a: Range, b: Range) => a.join(" ") === b.join(" ");
const isNumber = (text: string) => text.trim() !== "" && Number.isFinite(Number(text));

/**
 * One size channel: a fixed value, or an attribute driving it between a
 * min→max pixel range. The domain resolves server-side when the attribute
 * is picked; range edits keep the resolved domain. What is typed in an end is
 * drawn with each letter and saved as the field is left. A size that does not
 * fit is taken neither as it is nor as the nearest one, and moves no other
 * end: the map is as it was before the typing, and once the field is left the
 * reason stands under it.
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
  // One end while it is typed, and after it was left with a size refused.
  const [typed, setTyped] = useState<{ end: 0 | 1; text: string; left: boolean } | null>(null);
  // What Escape gave back, until the field is left: a range that was refused
  // is still the one in force then.
  const [givenBack, setGivenBack] = useState<Range | null>(null);
  const [known, setKnown] = useState(inForce);
  if (!same(known, inForce)) {
    setKnown(inForce);
    setGivenBack(null);
    if (typed?.left) setTyped(null);
  }
  const before = givenBack ?? inForce;
  const problem = (end: 0 | 1, text: string): string | null => {
    if (!isNumber(text)) return null;
    const size = Number(text), [low, high] = before;
    if (size < 0) return "A size cannot be below 0 px. Type a larger size.";
    if (size > rangeCap) return `A size cannot be above ${rangeCap} px. Type a smaller size.`;
    if (end === 0 && size > high) return `The minimum is above the maximum, ${high} px. Type a smaller size.`;
    if (end === 1 && size < low) return `The maximum is below the minimum, ${low} px. Type a larger size.`;
    return null;
  };
  /** The range with a typed end where it fits, else as before the typing. */
  const taken = (end: 0 | 1, text: string): Range => {
    const next: Range = [...before];
    if (isNumber(text) && !problem(end, text)) next[end] = Number(text);
    return next;
  };
  /** The map draws this range; the one in force needs no saving. */
  const draw = (next: Range) => {
    if (!same(next, shown)) (same(next, inForce) ? takeBack : preview)(next);
  };
  const typeEnd = (end: 0 | 1, text: string) => {
    if (!scale) return;
    setTyped({ end, text, left: false });
    if (draws) draw(taken(end, text));
  };
  const leaveEnd = () => {
    if (typed) {
      draw(taken(typed.end, typed.text));
      setTyped(problem(typed.end, typed.text) ? { ...typed, left: true } : null);
    }
    setGivenBack(null);
    void finish();
  };
  const giveBack = (range: Range) => {
    setTyped(null);
    setGivenBack(same(range, inForce) ? null : range);
    draw(range);
  };
  const refusal = typed?.left ? problem(typed.end, typed.text) : null;

  const stored = useAcceptedSetting<SizeScale>(field[1]), part = useLayerPart(`${field[1]}.range`);
  // The other end is the one in force, also where it was changed meanwhile.
  const range = typed && !typed.left ? taken(typed.end, typed.text) : shown;
  // What is typed counts as a change, also where the map does not draw it.
  const now: (number | string)[] = [...range];
  if (typed) now[typed.end] = isNumber(typed.text) ? Number(typed.text) : typed.text;
  // Escape gives both ends back, as they were accepted last.
  const both = wholeOf<(number | string)[]>(now, (range) => giveBack(range as Range),
    stored && stored.attribute === scale?.attribute ? stored.range : inForce);
  const endBox = (end: 0 | 1) => (
    <NumberInput
      tier="place"
      className={styles.num}
      min={0}
      max={rangeCap}
      step={fixedStep}
      value={typed?.end === end ? typed.text : range[end]}
      whole={both}
      part={part}
      disabled={disabled}
      aria-label={`${label} ${end === 0 ? "minimum" : "maximum"}`}
      {...fieldError(typed?.end === end && refusal, messageId)}
      onChange={(e) => typeEnd(end, e.target.value)}
      onBlur={leaveEnd}
      onKeyDown={(e) => {
        if (e.key === "Enter") e.currentTarget.blur();
      }}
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
      <FieldMessage id={messageId} polite>{refusal}</FieldMessage>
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
