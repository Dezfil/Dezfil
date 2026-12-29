"use client";

import type { ComponentProps } from "react";
import { LABEL_HALO_WIDTH_MAX, type LabelStyle } from "@/lib/style/style";
import { labelPaint } from "@/lib/style/label-paint";
import { useLabelTone } from "../label-tone";
import { SwitchRow } from "../../ui/Switch";
import { ColorRow, SliderRow } from "./rows";
import { UnsavedField } from "../unsaved/marks";
import styles from "../StylePanel.module.css";

type SliderHandlers = Pick<ComponentProps<typeof SliderRow>, "onChange" | "onPreview" | "onCommit">;

/**
 * The Label section's paint: one Automatic switch, then Color, Halo width
 * and Halo color. Each row shows the paint the map draws, resolved for the
 * tone the builder's canvas reported.
 *
 * The switch is on while the text and the halo both follow the map, and
 * puts both back when turned on. In this section the paint is one thing:
 * turning the switch off, or changing any row, makes the text and the
 * halo the label's own, each value left alone starting from what its row
 * showed, so nothing jumps on a dark map (the stored fallbacks are the
 * light recipe's). The style keeps the two choices apart, so a label
 * written with only one part of its own shows the switch off.
 */
export function LabelPaintRows({
  label,
  set,
  sliderHandlers,
}: {
  label: LabelStyle;
  /** Write these members over the label. */
  set: (partial: Partial<LabelStyle>) => void;
  /** The halo width slider's change, preview and commit, each writing
   * `extra` beside the width. */
  sliderHandlers: (key: "haloWidth", extra: Partial<LabelStyle>) => SliderHandlers;
}) {
  const paint = labelPaint(label, useLabelTone());
  const automatic = label.textPaint === "automatic" && label.haloPaint === "automatic";
  const ownPaint: Partial<LabelStyle> = {
    textPaint: "own",
    color: paint.color,
    haloPaint: "own",
    haloWidth: paint.haloWidth,
    haloColor: paint.haloColor,
  };
  return (
    <>
      <SwitchRow
        className={styles.checkRow}
        label={<>Automatic (follows the map)<UnsavedField field={["style.label.textPaint", "style.label.haloPaint"]} /></>}
        checked={automatic}
        data-label-paint
        onChange={(e) => set(e.target.checked ? { textPaint: "automatic", haloPaint: "automatic" } : ownPaint)}
      />
      <ColorRow
        label="Color"
        field="style.label.color"
        name="Label color"
        color={paint.color}
        onChange={(color) => set({ ...ownPaint, color })}
      />
      <SliderRow
        label="Halo width"
        field="style.label.haloWidth"
        value={paint.haloWidth}
        min={0}
        max={LABEL_HALO_WIDTH_MAX}
        step={0.05}
        {...sliderHandlers("haloWidth", ownPaint)}
      />
      <ColorRow
        label="Halo color"
        field="style.label.haloColor"
        name="Label halo color"
        color={paint.haloColor}
        onChange={(haloColor) => set({ ...ownPaint, haloColor })}
      />
    </>
  );
}
