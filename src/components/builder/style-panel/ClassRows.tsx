"use client";

import { Fragment, useId, useState } from "react";
import type { FillPaint, QuantileFill, RgbaColor } from "@/lib/style/style";
import { toHex, fromHex } from "@/lib/style/color";
import { classLabels } from "@/lib/style/class-labels";
import type { LegendChannel } from "@/lib/style/legend";
import { FieldMessage } from "../../ui/Field";
import { useLayerPart, useSentSetting } from "../unsaved/marks";
import { same } from "../unsaved/layer-fields";
import { BreakInput, compactNumber, type Field } from "./rows";
import { customBreaks } from "./custom-breaks";
import styles from "../StylePanel.module.css";

/** A typed boundary that was not taken; null is a text that is no number. */
interface Refused { index: number; value: number | null; over: string }

/** Which boundary of which column stands there. */
const boundaryAt = (paint: QuantileFill, index: number) => `${paint.attribute} ${paint.breaks[index]}`;

/** The boundaries with one of them moved, or null where it would leave its
 * place between its neighbors. */
const withBoundary = (breaks: readonly number[], index: number, value: number): number[] | null =>
  value > (breaks[index - 1] ?? -Infinity) && value < (breaks[index + 1] ?? Infinity) ? breaks.map((b, i) => (i === index ? value : b)) : null;

/**
 * A channel's class rows in the Style panel: one per legend entry, its
 * colour editable in place and, on a classed paint, its upper boundary
 * editable where the legend's text names it. The rows read the same
 * derivation the legend does, so the two never disagree; any palette-level
 * action recomputes and replaces these hand edits.
 */
export function ClassRows({
  paint,
  field = [],
  legend,
  channel,
  custom,
  disabled,
  onPaint,
}: {
  paint: FillPaint;
  /** Where it is stored; the last of several has the classes. */
  field?: Field;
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
  const path = [field].flat().at(-1);
  const stored = useSentSetting<FillPaint>(path ?? ""), part = useLayerPart(`${path}.breaks`);
  /** The same classes as they were sent last. */
  const sent = paint.type === "quantile" && stored?.type === "quantile" && stored.attribute === paint.attribute && stored.breaks.length === paint.breaks.length ? stored : null;
  // The typed boundaries that were not taken, each with the one it was typed
  // over: until that one is another, the text stays with its reason.
  const [typed, setTyped] = useState<readonly Refused[]>([]);
  const refused = paint.type === "quantile" ? typed.filter(({ index, over }) => over === boundaryAt(paint, index)) : [];
  const refuse = (index: number, value?: number | null) => setTyped([
    ...refused.filter((one) => one.index !== index),
    ...(value === undefined || paint.type !== "quantile" ? [] : [{ index, value, over: boundaryAt(paint, index) }]),
  ]);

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
    if (value !== null && value === breaks[index]) return refuse(index);
    let next = value === null ? null : withBoundary(breaks, index, value);
    if (!next) return refuse(index, value);
    // One refused before is taken along where this one makes room for it.
    const waiting = refused.filter((one) => {
      const both = one.index === index || one.value === null ? null : withBoundary(next!, one.index, one.value);
      if (both) next = both;
      return !both && one.index !== index;
    });
    setTyped(waiting);
    // A typed boundary keeps the value typed. Back at those sent last, the
    // classes have their method again as well.
    onPaint(sent && same(next, sent.breaks) ? { ...paint, breaks: next, method: sent.method, baseMethod: sent.baseMethod } : customBreaks(paint, next));
  };

  /** What a boundary can be, where the typed one was not taken. */
  const boundaryRule = (breaks: number[], { index, value }: Refused) => {
    // Somebody else's change made room for it, and theirs is not the hand
    // that takes it.
    if (value !== null && withBoundary(breaks, index, value)) return `${compactNumber(value)} fits now. Press Enter in the box to use it.`;
    const [low, high] = [breaks[index - 1], breaks[index + 1]].map((b) => (b === undefined ? null : compactNumber(b)));
    if (low !== null && high !== null) return `Type a number between ${low} and ${high}.`;
    return high !== null ? `Type a number below ${high}.` : low !== null ? `Type a number above ${low}.` : "Type a number.";
  };

  return (
    <div className={styles.legendPreview}>
      {legend.entries.map((e, i) => {
        const lead = labels?.[i]?.lead;
        const wrong = refused.find((one) => one.index === i);
        const refusal = paint.type === "quantile" && wrong ? boundaryRule(paint.breaks, wrong) : null;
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
                    sent={sent?.breaks[i]}
                    disabled={disabled}
                    name={`${channel} class boundary ${i + 1}`}
                    part={path && part && `${part}.${i}`}
                    refusal={refusal}
                    refusalId={`${messageId}${i}`}
                    onCommit={(v) => editBreak(i, v)}
                  />
                </span>
              ) : (
                <span className={styles.legendLabel}>{e.label}</span>
              )}
            </div>
            {refusal && <FieldMessage id={`${messageId}${i}`}>{refusal}</FieldMessage>}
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
