"use client";

import type { KeyboardEvent } from "react";
import type { SizeScale } from "@/lib/style/style";
import type { LayerField } from "@/lib/layer-service";
import { NumberInput, Select } from "../../ui/Field";
import { wholeOf } from "../../ui/take-back";
import { SliderRow } from "./rows";
import { useSliderInteraction } from "./use-slider-interaction";
import { UnsavedField, useAcceptedSetting, useLayerPart } from "../unsaved/marks";
import styles from "../StylePanel.module.css";

/**
 * One size channel: a fixed value, or an attribute driving it between a
 * min→max pixel range. The domain resolves server-side when the attribute
 * is picked; range edits keep the resolved domain. What is typed in an end is
 * drawn with each letter and saved as the field is left.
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

  const by = (range: [number, number]) => ({ ...scale!, range });
  const { shown: range, preview, finish, takeBack } = useSliderInteraction({
    value: scale?.range ?? defaultRange,
    onChange: (range) => onScale(by(range)),
    onPreview: onScalePreview && ((range) => onScalePreview(by(range))),
    onCommit: onScaleCommit && ((range) => onScaleCommit(by(range))),
  });
  const stored = useAcceptedSetting<SizeScale>(field[1]), part = useLayerPart(`${field[1]}.range`);
  // One end can push the other: Escape gives both back.
  const both = wholeOf(range, takeBack, stored?.attribute === scale?.attribute ? stored?.range : undefined);
  const changeRange = (index: 0 | 1, value: number) => {
    if (!scale || !Number.isFinite(value)) return;
    // Pushed from where it stands without what is typed: a "3" on the way to
    // "30" does not take the smaller end down with it.
    const next: [number, number] = [...scale.range];
    next[index] = Math.min(Math.max(value, 0), rangeCap);
    if (next[0] > next[1]) next[index === 0 ? 1 : 0] = next[index];
    preview(next);
  };
  const saves = {
    onBlur: () => void finish(),
    onKeyDown: (event: KeyboardEvent<HTMLInputElement>) => { if (event.key === "Enter") event.currentTarget.blur(); },
  };

  // The size itself leads: the slider — or, when a field drives it, the
  // pixel range — under the channel's own name; the fixed-vs-field
  // choice reads as a plain "Scale by" row beneath.
  return (
    <>
      {scale ? (
        <div className={styles.row}>
          <span className={styles.rowLabel}>{label}<UnsavedField field={field} /></span>
          <NumberInput
            tier="place"
            className={styles.num}
            min={0}
            max={rangeCap}
            step={fixedStep}
            value={range[0]}
            whole={both}
            part={part}
            {...saves}
            disabled={disabled}
            aria-label={`${label} minimum`}
            onChange={(e) => changeRange(0, Number(e.target.value))}
          />
          <span className={styles.rangeSep}>–</span>
          <NumberInput
            tier="place"
            className={styles.num}
            min={0}
            max={rangeCap}
            step={fixedStep}
            value={range[1]}
            whole={both}
            part={part}
            {...saves}
            disabled={disabled}
            aria-label={`${label} maximum`}
            onChange={(e) => changeRange(1, Number(e.target.value))}
          />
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
