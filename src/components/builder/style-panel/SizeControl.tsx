"use client";

import { useId, useState } from "react";
import type { SizeScale } from "@/lib/style/style";
import type { LayerField } from "@/lib/layer-service";
import { FieldMessage, NumberInput, Select, fieldError } from "../../ui/Field";
import { SliderRow, type Field } from "./rows";
import { UnsavedField } from "../unsaved/marks";
import styles from "../StylePanel.module.css";

const isNumber = (text: string) => text.trim() !== "" && Number.isFinite(Number(text));

/**
 * One size channel: a fixed value, or an attribute driving it between a
 * min→max pixel range. The domain resolves server-side when the attribute
 * is picked; range edits keep the resolved domain.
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
}: {
  label: string;
  field?: Field;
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

  const messageId = useId();
  // One end while it is typed. What fits is taken with every key and every
  // click on the box's arrows. What does not is taken neither as it is nor as
  // the nearest size: the range is again what it was before the typing, and
  // once the box is left the reason stands under it.
  const [typed, setTyped] = useState<{ end: 0 | 1; text: string; before: [number, number]; left: boolean } | null>(null);
  const range = scale?.range.join(" ");
  const [stored, setStored] = useState(range);
  if (stored !== range) {
    setStored(range);
    if (typed?.left) setTyped(null);
  }
  const problem = (end: 0 | 1, text: string, [low, high]: [number, number]): string | null => {
    if (!isNumber(text)) return null;
    const size = Number(text);
    if (size < 0) return "A size cannot be below 0 px. Type a larger size.";
    if (size > rangeCap) return `A size cannot be above ${rangeCap} px. Type a smaller size.`;
    if (end === 0 && size > high) return `The minimum is above the maximum, ${high} px. Type a smaller size.`;
    if (end === 1 && size < low) return `The maximum is below the minimum, ${low} px. Type a larger size.`;
    return null;
  };
  const typeEnd = (end: 0 | 1, text: string) => {
    if (!scale) return;
    const before = typed?.end === end ? typed.before : scale.range;
    setTyped({ end, text, before, left: false });
    if (!isNumber(text)) return;
    const next: [number, number] = [...before];
    if (!problem(end, text, before)) next[end] = Number(text);
    if (next.join(" ") !== range) onScale({ ...scale, range: next });
  };
  const leaveEnd = () => {
    if (typed && scale && problem(typed.end, typed.text, scale.range)) setTyped({ ...typed, left: true });
    else setTyped(null);
  };
  const refusal = typed?.left && scale ? problem(typed.end, typed.text, scale.range) : null;
  const endBox = (range: [number, number], end: 0 | 1) => (
    <NumberInput
      tier="place"
      className={styles.num}
      min={0}
      max={rangeCap}
      step={fixedStep}
      value={typed?.end === end ? typed.text : range[end]}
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
          {endBox(scale.range, 0)}
          <span className={styles.rangeSep}>–</span>
          {endBox(scale.range, 1)}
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
