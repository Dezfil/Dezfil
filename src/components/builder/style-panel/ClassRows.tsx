"use client";

import { Fragment, useId, useState } from "react";
import type { FillPaint, RgbaColor } from "@/lib/style/style";
import { toHex, fromHex } from "@/lib/style/color";
import { classLabels } from "@/lib/style/class-labels";
import type { LegendChannel } from "@/lib/style/legend";
import { FieldMessage } from "../../ui/Field";
import { BreakInput, compactNumber } from "./rows";
import { customBreaks } from "./custom-breaks";
import styles from "../StylePanel.module.css";

/**
 * A channel's class rows in the Style panel: one per legend entry, its
 * colour editable in place and, on a classed paint, its upper boundary
 * editable where the legend's text names it. The rows read the same
 * derivation the legend does, so the two never disagree; any palette-level
 * action recomputes and replaces these hand edits.
 */
export function ClassRows({
  paint,
  legend,
  channel,
  custom,
  disabled,
  onPaint,
}: {
  paint: FillPaint;
  legend: Pick<LegendChannel, "entries">;
  /** "Fill" or "Outline": the rows' accessible names carry it. */
  channel: string;
  /** The scale's boundaries are hand-edited. */
  custom: boolean;
  disabled: boolean;
  onPaint: (p: FillPaint) => void;
}) {
  const labels = paint.type === "quantile" ? classLabels(paint) : null;
  const messageId = useId();
  // A typed boundary that was not taken, and the boundaries it was typed
  // among: once those change, neither the text nor its reason holds.
  const [refused, setRefused] = useState<{ index: number; among: string } | null>(null);
  const among = paint.type === "quantile" ? paint.breaks.join() : "";
  const refusedAt = refused?.among === among ? refused.index : null;

  // "custom" marks the palette as hand-edited.
  const editColor = (index: number, color: RgbaColor) => {
    if (paint.type === "quantile") {
      const colors = paint.colors.map((c, i) => (i === index ? color : c));
      onPaint({ ...paint, colors, palette: "custom" });
    } else if (paint.type === "categorical") {
      if (index < paint.map.length) {
        const map = paint.map.map((m, i) => (i === index ? { ...m, color } : m));
        onPaint({ ...paint, map, palette: "custom" });
      } else {
        onPaint({ ...paint, other: color, palette: "custom" });
      }
    }
  };

  const editBreak = (index: number, value: number | null) => {
    if (paint.type !== "quantile") return;
    const { breaks } = paint;
    if (value !== null && value === breaks[index]) return setRefused(null);
    if (value === null || value <= (breaks[index - 1] ?? -Infinity) || value >= (breaks[index + 1] ?? Infinity)) {
      return setRefused({ index, among });
    }
    setRefused(null);
    // A typed boundary keeps the value typed.
    onPaint(customBreaks(paint, breaks.map((b, i) => (i === index ? value : b))));
  };

  /** What a boundary can be, where the typed one was not taken. */
  const boundaryRule = (breaks: number[], index: number) => {
    const [low, high] = [breaks[index - 1], breaks[index + 1]].map((b) => (b === undefined ? null : compactNumber(b)));
    if (low !== null && high !== null) return `Type a number between ${low} and ${high}.`;
    return high !== null ? `Type a number below ${high}.` : low !== null ? `Type a number above ${low}.` : "Type a number.";
  };

  return (
    <div className={styles.legendPreview}>
      {legend.entries.map((e, i) => {
        const lead = labels?.[i]?.lead;
        const refusal = paint.type === "quantile" && refusedAt === i ? boundaryRule(paint.breaks, i) : null;
        return (
          <Fragment key={i}>
            <div className={styles.legendRow}>
              <input
                type="color"
                className={styles.legendSwatchInput}
                title="Edit this class color"
                aria-label={`${channel} class ${i + 1} color`}
                value={toHex(e.color)}
                disabled={disabled}
                onChange={(ev) => editColor(i, fromHex(ev.target.value, e.color.a))}
              />
              {paint.type === "quantile" && lead !== undefined ? (
                <span className={styles.legendLabel}>
                  {lead ? `${lead} ` : null}
                  <BreakInput
                    key={`${i}:${paint.breaks[i]}`}
                    value={paint.breaks[i]}
                    disabled={disabled}
                    name={`${channel} class boundary ${i + 1}`}
                    refusal={refusal}
                    refusalId={messageId}
                    onCommit={(v) => editBreak(i, v)}
                  />
                </span>
              ) : (
                <span className={styles.legendLabel}>{e.label}</span>
              )}
            </div>
            {refusal && <FieldMessage id={messageId}>{refusal}</FieldMessage>}
          </Fragment>
        );
      })}
      <p className={styles.editHint}>
        {custom
          ? "Custom boundaries: palettes just recolor; picking a " +
            "method or changing steps recomputes."
          : "Click a color or boundary to edit it."}
      </p>
    </div>
  );
}
