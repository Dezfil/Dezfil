"use client";

import type { FillPaint, RgbaColor } from "@/lib/style/style";
import { toHex, fromHex } from "@/lib/style/color";
import { classLabels } from "@/lib/style/class-labels";
import type { LegendChannel } from "@/lib/style/legend";
import { useLayerPart } from "../unsaved/marks";
import { BreakInput } from "./rows";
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
  stored,
}: {
  paint: FillPaint;
  legend: Pick<LegendChannel, "entries">;
  /** "Fill" or "Outline": the rows' accessible names carry it. */
  channel: string;
  /** The scale's boundaries are hand-edited. */
  custom: boolean;
  disabled: boolean;
  onPaint: (p: FillPaint) => void;
  /** Where the layer stores the paint. */
  stored?: string;
}) {
  const part = useLayerPart(`${stored}.breaks`);
  const labels = paint.type === "quantile" ? classLabels(paint) : null;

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

  const editBreak = (index: number, value: number) => {
    if (paint.type !== "quantile") return;
    // Order is enforced server-side with an explanatory rejection; a typed
    // boundary keeps the value typed.
    onPaint(customBreaks(paint, paint.breaks.map((b, i) => (i === index ? value : b))));
  };

  return (
    <div className={styles.legendPreview}>
      {legend.entries.map((e, i) => {
        const lead = labels?.[i]?.lead;
        return (
          <div key={i} className={styles.legendRow}>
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
                  part={stored && part && `${part}.${i}`}
                  onCommit={(v) => editBreak(i, v)}
                />
              </span>
            ) : (
              <span className={styles.legendLabel}>{e.label}</span>
            )}
          </div>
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
