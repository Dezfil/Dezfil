"use client";

import { useId, useState } from "react";
import type { SizeScale } from "@/lib/style/style";
import type { LayerField } from "@/lib/layer-service";
import { FieldMessage, NumberInput, Select, fieldError } from "../../ui/Field";
import { SliderRow, type Field } from "./rows";
import { UnsavedField } from "../unsaved/marks";
import styles from "../StylePanel.module.css";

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
  // click on the box's arrows; what passes the other end is not, and once the
  // box is left the reason stands under it.
  const [typed, setTyped] = useState<{ end: 0 | 1; text: string; left: boolean } | null>(null);
  const [stored, setStored] = useState(scale?.range);
  if (stored !== scale?.range) {
    setStored(scale?.range);
    if (typed?.left) setTyped(null);
  }
  const typeEnd = (end: 0 | 1, text: string) => {
    setTyped({ end, text, left: false });
    if (!scale || text.trim() === "" || !Number.isFinite(Number(text))) return;
    const range: [number, number] = [...scale.range];
    range[end] = Math.min(Math.max(Number(text), 0), rangeCap);
    if (range[0] <= range[1]) onScale({ ...scale, range });
  };
  const passes = (range: [number, number]) =>
    typed !== null && typed.text.trim() !== "" && (typed.end === 0 ? Number(typed.text) > range[1] : Number(typed.text) < range[0]);
  const leaveEnd = () => {
    if (scale && passes(scale.range)) setTyped((now) => now && { ...now, left: true });
    else setTyped(null);
  };
  const refusal = scale && typed?.left && passes(scale.range)
    ? typed.end === 0
      ? `The minimum is above the maximum, ${scale.range[1]} px. Type a smaller size.`
      : `The maximum is below the minimum, ${scale.range[0]} px. Type a larger size.`
    : null;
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
