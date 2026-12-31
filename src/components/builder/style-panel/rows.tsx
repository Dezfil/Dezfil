"use client";

import { useState, type CSSProperties, type ReactNode } from "react";
import type { RgbaColor } from "@/lib/style/style";
import { toHex, fromHex } from "@/lib/style/color";
import { formatBreak } from "@/lib/style/class-labels";
import { useSliderInteraction } from "./use-slider-interaction";
import { Select, TextInput } from "../../ui/Field";
import { sliderClass } from "../../ui/Slider";
import { UnsavedField } from "../unsaved/marks";
import styles from "../StylePanel.module.css";

/** The setting a row shows, by the path it is stored under: the row says when
 * it is not saved. Several where one row stands for more than one. */
export type Field = string | readonly string[];

/** Boundaries read exactly like the legend does: the break formatter,
 * shared product-wide, every digit a boundary needs, grouping, exponents
 * on micro magnitudes. */
export function compactNumber(n: number): string {
  return formatBreak(n);
}

/** Where the kelp fill ends on the slider track — WebKit
 * cannot read the thumb position, so the row hands it over. */
export function sliderFill(
  value: number,
  min: number,
  max: number,
): CSSProperties {
  const pct = ((value - min) / (max - min || 1)) * 100;
  return { "--fill": `${Math.min(Math.max(pct, 0), 100)}%` } as CSSProperties;
}

/**
 * One class boundary (manual breaks). Commits on blur/Enter when actually
 * edited; the server enforces ascending order and explains rejections, so
 * this stays a plain input.
 */
export function BreakInput({
  value,
  disabled,
  onCommit,
  name,
  part,
}: {
  value: number;
  disabled: boolean;
  onCommit: (v: number) => void;
  /** The accessible name — positional, since boundaries repeat. */
  name: string;
  /** Which part of the map it is. */
  part?: string;
}) {
  const shown = compactNumber(value);
  const [text, setText] = useState(shown);
  const commit = () => {
    if (text === shown) return;
    // The display format is enterable as-is: commas strip, exponents parse.
    const v = Number(text.replace(/,/g, ""));
    if (!Number.isFinite(v)) {
      setText(shown);
      return;
    }
    onCommit(v);
  };
  return (
    <TextInput
      tier="place"
      className={styles.breakInput}
      value={text}
      accepted={shown}
      inputMode="decimal"
      disabled={disabled}
      aria-label={name}
      part={part}
      onChange={(e) => setText(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === "Enter") e.currentTarget.blur();
      }}
    />
  );
}

/**
 * A labelled select row: the row label is a visual fragment ("of",
 * "Show"), so the accessible name is a required, specific prop — the
 * association is structural, not per-site discipline.
 */
export function SelectRow({
  label,
  field,
  name,
  value,
  disabled,
  onChange,
  children,
}: {
  label: ReactNode;
  field?: Field;
  /** The accessible name — specific, because row labels repeat. */
  name: string;
  value: string;
  disabled?: boolean;
  onChange: (value: string) => void;
  children: ReactNode;
}) {
  return (
    <div className={styles.row}>
      <span className={styles.rowLabel}>{label}<UnsavedField field={field} /></span>
      <Select
        tier="place"
        className={styles.select}
        aria-label={name}
        value={value}
        disabled={disabled}
        onChange={(e) => onChange(e.target.value)}
      >
        {children}
      </Select>
    </div>
  );
}

export function ColorRow({
  label,
  field,
  color,
  onChange,
  name,
}: {
  label: string;
  field?: Field;
  color: RgbaColor;
  onChange: (c: RgbaColor) => void;
  /** The accessible name where the visible label repeats
   *  ("Color") — defaults to the label for already-distinct rows. */
  name?: string;
}) {
  return (
    <div className={styles.row}>
      <span className={styles.rowLabel}>{label}<UnsavedField field={field} /></span>
      <input
        type="color"
        className={styles.color}
        aria-label={name ?? label}
        value={toHex(color)}
        onChange={(e) => onChange(fromHex(e.target.value, color.a))}
      />
    </div>
  );
}

export function SliderRow({
  label,
  field,
  value,
  min,
  max,
  step,
  onChange,
  onPreview,
  onCommit,
}: {
  label: string;
  field?: Field;
  value: number;
  min: number;
  max: number;
  step: number;
  onChange: (v: number) => void;
  /** Optional direct-manipulation split. When both callbacks
   * are present, moves preview locally and release commits exactly once. */
  onPreview?: (v: number) => void;
  onCommit?: (v: number) => Promise<boolean>;
}) {
  const { shown, begin, preview, finish } = useSliderInteraction({
    value,
    onChange,
    onPreview,
    onCommit,
  });
  return (
    <div className={styles.row}>
      <span className={styles.rowLabel}>{label}<UnsavedField field={field} /></span>
      <input
        type="range"
        className={sliderClass}
        style={sliderFill(shown, min, max)}
        aria-label={label}
        min={min}
        max={max}
        step={step}
        value={shown}
        onPointerDown={begin}
        onPointerUp={() => void finish()}
        onPointerCancel={() => void finish()}
        onKeyDown={begin}
        onKeyUp={() => void finish()}
        onBlur={() => void finish()}
        onChange={(e) => preview(Number(e.target.value))}
      />
      {/* At most two places: the column holds four characters, and a value
          set over the API or read from an earlier halo can carry more. */}
      <span className={styles.rowValue}>{Number(shown.toFixed(2))}</span>
    </div>
  );
}
