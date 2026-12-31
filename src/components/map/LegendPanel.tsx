"use client";

import { TextInput } from "../ui/Field";
import { LockIcon } from "../ui/icons";
import { layerPart } from "../ui/typed-parts";
import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import type { LayerStyle, RgbaColor } from "@/lib/style/style";
import {
  constantSwatch,
  legendFor,
  type Legend,
  type LegendRamp,
  type SizeChannel,
} from "@/lib/style/legend";
import { HEATMAP_KEY, legendLabelsOf, type LegendLabels } from "@/lib/style/legend-keys";
import { legendName } from "@/lib/style/legend-order";
import { sequentialColors, DEFAULT_SEQUENTIAL } from "@/lib/style/palettes";
import type { LayerViz, LegendAttrs } from "@/lib/viz";
import type { LayerRenderGeometryType } from "@/lib/layer-service";
import { GradientRamp } from "../GradientRamp";
import type { ClusterEnds } from "@/lib/style/drawn";
import { useDrawnEnds } from "./drawn-ends";
import { IconSign, legendIcon, LegendSign } from "./LegendSign";
import { fitLegendWidth } from "./legend-fit";
import { useScrollByKeyboard } from "./scroll-by-keyboard";
import styles from "./LegendPanel.module.css";

/** The horizontal rows the width rule measures, and the fluid pieces
 * that contribute a floor instead of a wish (legend-fit). */
const FIT_CLASSES = {
  rows: [
    styles.title,
    styles.constantRow,
    styles.unavailable,
    styles.entry,
    styles.heatRow,
    styles.sizeRow,
    styles.rampAxis,
    styles.channelHead,
  ],
  fluid: [styles.heatRamp, styles.rampBar],
};

function rgba(c: { r: number; g: number; b: number; a: number }): string {
  return `rgba(${c.r}, ${c.g}, ${c.b}, ${c.a})`;
}

/** The panel's own contribution rule, callable without rendering: which
 * layers actually put an entry in the legend. The export card asks this
 * to decide legend presence — one predicate, no drift. `drawn` is what the
 * map beside the legend tells of its clusters. */
export function legendItems(layers: NamedStyle[], drawn?: ReadonlyMap<string, ClusterEnds>) {
  return layers
    .filter((l) => l.visible && l.inLegend !== false)
    .map((l) => {
      const unavailable = l.unavailable === true;
      const heatmap = !unavailable && l.viz?.type === "heatmap";
      const legend = heatmap || unavailable
        ? null
        : legendFor(l.style, l.viz, { geometryType: l.geometryType, intervals: l.intervals, ends: (l.id && drawn?.get(l.id)) || null });
      return {
        unavailable,
        id: l.id,
        title: legendName(l),
        layerName: l.name,
        heatmap,
        legend,
        // An all-constant layer shows one swatch row: the colour it
        // actually draws, stroke for stroked geometries.
        constant:
          heatmap || unavailable || legend !== null
            ? null
            : constantSwatch(l.style, l.viz, l.geometryType),
        icon: legendIcon(l.viz),
        labels: legendLabelsOf(l),
        sentLabels: l.sentLabels,
        attrs: l.legendAttrs ?? null,
      };
    })
    .filter((l) => l.unavailable || l.heatmap || l.legend !== null || l.constant !== null);
}

export interface NamedStyle {
  /** Layer id — lets builder clicks name their layer. */
  id?: string;
  name: string;
  style: LayerStyle;
  visible: boolean;
  /** Whoever looks may not see the layer's data: it keeps its place, without
   * the colors of what is not drawn. */
  unavailable?: boolean;
  /** Layers can be excluded from the legend; default included. */
  inLegend?: boolean;
  /** Heatmaps show a density ramp instead of fill classes. */
  viz?: LayerViz;
  /** The rendered geometry, when known: the constant-row
   * swatch shows the stroke for stroked geometries, the fill elsewhere. */
  geometryType?: LayerRenderGeometryType;
  /** The columns that hold time differences, whose classes read as words. */
  intervals?: readonly string[];
  /** Legend text overrides; absent/null = automatic. */
  legendTitle?: string | null;
  legendLabels?: (string | null)[] | null;
  legendLabelsByKey?: LegendLabels | null;
  /** Where labels are edited: the same as they were sent last. */
  sentLabels?: LegendLabels | null;
  /** Per-channel attribute-name overrides; null = automatic. */
  legendAttrs?: LegendAttrs | null;
}

const HEAT_RAMP_CSS = `linear-gradient(90deg, ${sequentialColors(
  6,
  DEFAULT_SEQUENTIAL,
  false,
)
  .map(rgba)
  .join(", ")})`;

/** A piece of legend text the builder can click to edit. */
export interface LegendTextTarget {
  layerId: string;
  field: "title" | "attr" | "label";
  /** For attr clicks: which channel's variable name. */
  channel?: keyof LegendAttrs;
  /** For label clicks: the key of the line. */
  line?: string;
}

/**
 * A legend label that edits in place: click puts a caret in the text right
 * there — no rail round-trip. Blank or the automatic text commits as
 * automatic; Enter commits, Escape cancels.
 */
function InlineLabel({
  auto,
  override,
  sent,
  onCommit,
  context,
  part,
}: {
  auto: string;
  override: string | null;
  /** The override as it was sent last. */
  sent: string | null;
  onCommit: ((value: string | null) => void) | null;
  /** Names the edit affordance for assistive tech — the layer's
   *  name, so labels in different layers tell apart even when legend
   *  titles collide. */
  context?: string;
  /** Which part of the map it is, for a page that others change as well. */
  part?: string;
}) {
  const display = override?.trim() || auto;
  const [draft, setDraft] = useState<string | null>(null);
  const opened = useRef("");
  const buttonRef = useRef<HTMLButtonElement | null>(null);
  // A keyboard exit (Enter/Escape) puts focus back on the button the
  // editor replaced; a pointer blur means focus went somewhere on
  // purpose and must not be yanked back.
  const restoreFocus = useRef(false);
  const enterArmed = useRef(false);
  useEffect(() => {
    if (draft === null && restoreFocus.current) {
      restoreFocus.current = false;
      buttonRef.current?.focus();
    }
  }, [draft]);

  if (!onCommit) return <>{display}</>;
  if (draft === null) {
    return (
      <button
        ref={buttonRef}
        type="button"
        className={styles.editable}
        data-hint="Click to edit"
        data-hint-always=""
        aria-label={`Edit label "${display}"${context ? `, ${context}` : ""}`}
        onClick={() => { opened.current = display; setDraft(display); }}
      >
        {display}
      </button>
    );
  }
  return (
    <TextInput
      tier="place"
      className={styles.labelInput}
      data-legend-label
      value={draft}
      accepted={sent?.trim() || auto}
      autoFocus
      aria-label={`Legend label${context ? `, ${context}` : ""}`}
      size={Math.max(draft.length, 4)}
      onFocus={(e) =>
        e.currentTarget.setSelectionRange(
          e.currentTarget.value.length,
          e.currentTarget.value.length,
        )
      }
      onChange={(e) => setDraft(e.target.value)}
      part={part}
      onBlur={() => {
        const value = draft.trim();
        setDraft(null);
        // Left as it was opened it changes nothing: the stored text may be another by now.
        if (draft !== opened.current) onCommit(value === "" || value === auto ? null : value);
      }}
      onKeyDown={(e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          enterArmed.current = true;
        }
      }}
      onCancel={() => {
        restoreFocus.current = true;
        setDraft(null); // cancel — nothing commits
      }}
      onTakeBack={(old) => onCommit(old === auto ? null : old)}
      onKeyUp={(e) => {
        // Commit on a release whose press STARTED here: a keydown-blur
        // let the same press's keyup re-activate the restored button
        // (reopening the editor), and a bare keyup-commit let the
        // opening press's release close it — the armed pair takes both
        // halves from the same key travel.
        if (e.key === "Enter" && enterArmed.current) {
          enterArmed.current = false;
          restoreFocus.current = true;
          e.currentTarget.blur();
        }
      }}
    />
  );
}

function sizeRowText(s: SizeChannel): string {
  return `${s.labels[0]} – ${s.labels[1]}`;
}

/** The continuous ramp as a CSS gradient — stop positions
 * honored so custom palettes read exactly as they map, and colors that are
 * drawn as steps shown as steps. */
function rampCss(ramp: LegendRamp): string {
  const n = ramp.colors.length;
  if (ramp.stepped) {
    return `linear-gradient(90deg, ${ramp.colors
      .map((c, i) => `${rgba(c)} ${((i / n) * 100).toFixed(1)}% ${(((i + 1) / n) * 100).toFixed(1)}%`)
      .join(", ")})`;
  }
  const at = (i: number) =>
    ramp.positions ? ramp.positions[i] : n === 1 ? 0 : i / (n - 1);
  return `linear-gradient(90deg, ${ramp.colors
    .map((c, i) => `${rgba(c)} ${(at(i) * 100).toFixed(1)}%`)
    .join(", ")})`;
}

/**
 * Map legend, derived from layer styles: every data-driven channel shows —
 * fill and outline classes, size ranges; constant channels show none.
 * Shared by builder and published viewer; the builder passes onTextClick so
 * legend text becomes an edit shortcut.
 */
export function LegendPanel({
  layers,
  onTextClick,
  onLabelEdit,
  docked = false,
}: {
  layers: NamedStyle[];
  onTextClick?: (target: LegendTextTarget) => void;
  /** Builder only: labels edit in place. */
  onLabelEdit?: (layerId: string, line: string, value: string | null) => void;
  /** A rail child fills the widget-card column instead of applying the
   * standalone variant-D content fit. */
  docked?: boolean;
}) {
  const drawn = useDrawnEnds();
  const items = useMemo(() => legendItems(layers, drawn), [layers, drawn]);
  const cardRef = useRef<HTMLDivElement | null>(null);

  // The width rule (legend-fit): refit whenever content changes, and
  // once more when the fonts settle — measured text is font-shaped.
  useLayoutEffect(() => {
    const card = cardRef.current;
    if (!card) return;
    if (docked) {
      card.style.removeProperty("width");
      return;
    }
    fitLegendWidth(card, FIT_CLASSES);
    let stale = false;
    void document.fonts?.ready?.then(() => {
      if (!stale && cardRef.current) fitLegendWidth(cardRef.current, FIT_CLASSES);
    });
    return () => {
      stale = true;
    };
  }, [items, docked]);
  useScrollByKeyboard(cardRef, items);

  if (items.length === 0) return null;

  return (
    <div
      className={styles.legend}
      data-map-legend
      data-docked={docked || undefined}
      ref={cardRef}
    >
      {items.map(
        (
          { id, title, layerName, unavailable, heatmap, legend, constant, icon, labels, sentLabels, attrs },
          block,
        ) => (
        // By layer, so that a label being typed outlives a change above it.
        <div key={id ?? `${title}:${block}`} className={styles.block}>
          <LegendBlock
            title={title}
            layerName={layerName}
            unavailable={unavailable}
            heatmap={heatmap}
            legend={legend}
            constant={constant}
            icon={icon}
            labels={labels}
            sentLabels={sentLabels}
            attrs={attrs}
            onText={
              onTextClick && id
                ? (t) => onTextClick({ layerId: id, ...t })
                : undefined
            }
            onLabel={
              onLabelEdit && id
                ? (line, value) => onLabelEdit(id, line, value)
                : undefined
            }
            partOf={(line) => (id ? layerPart(id, `legendLabelsByKey.${line}`) : undefined)}
          />
        </div>
        ),
      )}
    </div>
  );
}

function LegendBlock({
  title,
  layerName,
  unavailable,
  heatmap,
  legend,
  constant,
  icon,
  labels,
  sentLabels = labels,
  attrs,
  onText,
  onLabel,
  partOf,
}: {
  title: string;
  /** The layer's own name — naming context that survives legend-title
   *  collisions. */
  layerName: string;
  unavailable: boolean;
  heatmap: boolean;
  legend: Legend | null;
  /** The all-constant swatch; null when channels exist. */
  constant: RgbaColor | null;
  /** The image of a layer's icons, which stand here for its colors. */
  icon: string | null;
  labels: LegendLabels | null;
  sentLabels?: LegendLabels | null;
  attrs: LegendAttrs | null;
  onText?: (target: Omit<LegendTextTarget, "layerId">) => void;
  onLabel?: (line: string, value: string | null) => void;
  /** Which part of the map the label of a line is. */
  partOf: (line: string) => string | undefined;
}) {
  const clickable = onText !== undefined;
  /** Builder-only: the text is a real edit control — focusable,
   *  named, and keyboard-activatable — that hands off to its rail field
   *  exactly as the click always has. Viewers get plain text. */
  const editText = (
    target: Omit<LegendTextTarget, "layerId">,
    name: string,
    content: ReactNode,
  ) =>
    clickable ? (
      <button
        type="button"
        className={styles.editable}
        data-hint="Click to edit"
        data-hint-always=""
        aria-label={name}
        onClick={() => onText(target)}
      >
        {content}
      </button>
    ) : (
      <span>{content}</span>
    );

  if (unavailable) {
    return (
      <div className={styles.unavailable} data-legend-unavailable>
        <span className={styles.nothing} aria-hidden />
        <span className={styles.constantTitle}>
          {editText({ field: "title" }, `Edit legend title, ${layerName}`, title)}
        </span>
        <span className={styles.lock} role="img" aria-label="Not available to you" title="Not available to you"><LockIcon /></span>
      </div>
    );
  }

  // The all-constant row: the layer's one colour beside its title — no
  // attribute line, no label slots.
  if (constant) {
    return (
      <div className={styles.constantRow}>
        <LegendSign color={constant} icon={icon} swatch={styles.swatch} />
        <span className={styles.constantTitle}>
          {editText(
            { field: "title" },
            `Edit legend title, ${layerName}`,
            title,
          )}
        </span>
      </div>
    );
  }

  if (heatmap || !legend) {
    return (
      <>
        <div className={styles.title}>
          {editText(
            { field: "title" },
            `Edit legend title, ${layerName}`,
            title,
          )}
        </div>
        <div className={styles.heatRow}>
          <GradientRamp className={styles.heatRamp} gradient={HEAT_RAMP_CSS} />
          <span className={styles.label}>
            <InlineLabel
              auto="Density"
              override={labels?.[HEATMAP_KEY] ?? null}
              sent={sentLabels?.[HEATMAP_KEY] ?? null}
              onCommit={onLabel ? (v) => onLabel(HEATMAP_KEY, v) : null}
              context={layerName}
              part={partOf(HEATMAP_KEY)}
            />
          </span>
        </div>
      </>
    );
  }

  // One color channel and nothing else keeps the compact layout; more
  // channels get labelled sub-blocks. A label belongs to the key of its line;
  // attribute names are overridable per channel and hideable — an explicit
  // null renders no attribute line at all.
  const attrName = (channel: keyof LegendAttrs, auto: string): string | null => {
    const v = attrs?.[channel];
    if (v === null) return null;
    return v?.trim() || auto;
  };
  const attrSpan = ({ channel, heading, words }: { channel: keyof LegendAttrs; heading: string; words: string }) => {
    const name = attrName(channel, words);
    return name === null ? null : (
      <span className={styles.attr} title={clickable ? undefined : name}>
        {editText(
          { field: "attr", channel },
          `Edit ${heading} variable name, ${layerName}`,
          name,
        )}
      </span>
    );
  };
  const multi = legend.paints.length + legend.sizes.length > 1;
  return (
    <>
      <div className={styles.title}>
        {editText({ field: "title" }, `Edit legend title, ${layerName}`, title)}
        {!multi && attrSpan(legend.paints[0] ?? legend.sizes[0])}
      </div>
      {legend.paints.map((p) => {
        return (
          <div key={p.channel} className={styles.channel}>
            {multi && (
              <div className={styles.channelHead}>
                {p.heading}
                {attrSpan(p)}
              </div>
            )}
            {p.ramp && (
              <div className={styles.rampRow}>
                <GradientRamp
                  className={styles.rampBar}
                  data-ramp
                  gradient={rampCss(p.ramp)}
                />
                <div className={styles.rampAxis}>
                  <span>{p.ramp.labels[0]}</span>
                  {p.ramp.center !== undefined && (
                    <span className={styles.rampCenter}>
                      ◦ {p.ramp.center}
                    </span>
                  )}
                  {p.ramp.labels[1] !== p.ramp.labels[0] && <span>{p.ramp.labels[1]}</span>}
                </div>
              </div>
            )}
            {p.entries.length > 0 && (
              <ul className={styles.entries}>
                {p.entries.map((e) => (
                  <li key={e.key} className={styles.entry}>
                    <LegendSign color={e.color} icon={icon} swatch={styles.swatch} />
                    <span className={styles.label}>
                      <InlineLabel
                        auto={e.label}
                        override={labels?.[e.key] ?? null}
                        sent={sentLabels?.[e.key] ?? null}
                        onCommit={onLabel ? (v) => onLabel(e.key, v) : null}
                        context={layerName}
                        part={partOf(e.key)}
                      />
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        );
      })}
      {legend.sizes.map((s) => {
        return (
          <div key={s.channel} className={styles.channel}>
            {multi && (
              <div className={styles.channelHead}>
                {s.heading}
                {attrSpan(s)}
              </div>
            )}
            <div className={styles.sizeRow}>
              <span className={styles.sizeGlyph} aria-hidden>
                {s.channel === "height" ? (
                  <>
                    <i className={styles.barSmall} />
                    <i className={styles.barLarge} />
                  </>
                ) : icon && s.channel === "radius" ? (
                  <>
                    <IconSign icon={icon} color={s.color} className={styles.iconSmall} />
                    <IconSign icon={icon} color={s.color} className={styles.iconLarge} />
                  </>
                ) : (
                  <>
                    <i className={styles.dotSmall} style={{ background: s.color && rgba(s.color) }} data-of-color={s.color ? "" : undefined} />
                    <i className={styles.dotLarge} style={{ background: s.color && rgba(s.color) }} data-of-color={s.color ? "" : undefined} />
                  </>
                )}
              </span>
              <span className={styles.label}>
                <InlineLabel
                  auto={sizeRowText(s)}
                  override={labels?.[s.key] ?? null}
                  sent={sentLabels?.[s.key] ?? null}
                  onCommit={onLabel ? (v) => onLabel(s.key, v) : null}
                  context={layerName}
                  part={partOf(s.key)}
                />
              </span>
            </div>
          </div>
        );
      })}
    </>
  );
}
