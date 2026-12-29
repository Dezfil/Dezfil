"use client";

import type { Layer } from "@/lib/metadata/maps";
import type { FillPaint, LayerStyle } from "@/lib/style/style";
import { DEFAULT_FILL } from "@/lib/style/palettes";
import {
  isAggregated,
  ARC_HEIGHT,
  CLUSTER_RADIUS_PX,
  GRID_CELL_KM,
  HEX_CELL_KM,
  HEATMAP_RADIUS_PX,
  HEATMAP_INTENSITY,
  ELEVATION_HEIGHT,
  type Aggregate,
  type AggregatedViz,
  type CellElevation,
  type ClusterViz,
  type LayerFilter,
  type LayerViz,
  type OdViz,
} from "@/lib/viz";
import { representativeColor } from "@/lib/style/style";
import {
  odPossible,
} from "@/lib/od";
import type { MapTimeline } from "@/lib/timeline";
import type { HeatmapControlField } from "@/lib/heatmap-quality";
import {
  vizTile,
  type LayerRenderData,
} from "./render-data";
import { CollapsibleSection } from "./CollapsibleSection";
import { SwitchRow } from "../ui/Switch";
import { HoverFieldsSections } from "./style-panel/HoverFieldsSections";
import { FilterSection } from "./FilterSection";
import {
  VizPointsIcon,
  VizArcIcon,
  VizLineIcon,
  VizClusterIcon,
  VizIconIcon,
  VizHexbinIcon,
  VizGridIcon,
  VizHeatmapIcon,
} from "../ui/icons";
import { IconPicker } from "./style-panel/IconPicker";
import { LabelSection } from "./style-panel/LabelSection";
import { PanelFailureNotes } from "./style-panel/PanelFailureNotes";
import { useStyleEditing, endpointKey, endpointFromKey, endpointLabel } from "./style-panel/use-style-editing";
import { PaintControls } from "./style-panel/PaintControls";
import { SizeControl } from "./style-panel/SizeControl";
import { CellSizeRow } from "./style-panel/size-rows";
import { ColorRow, SelectRow, SliderRow } from "./style-panel/rows";
import { geometryTile } from "./style-panel/geometry-tile";
import { LayerFields, UnsavedField } from "./unsaved/marks";
import { DRAWN_AS, panelSections } from "./unsaved/layer-fields";
import styles from "./StylePanel.module.css";

export interface StylePanelProps {
  layer: Layer;
  render?: LayerRenderData;
  /** The renderer-settled label count for the Label
   * section's honest line; null while unknown. */
  labelCount?: import("./style-panel/LabelSection").LabelCount | null;
  onStyle: (style: LayerStyle) => void;
  onStylePreview?: (partial: Partial<LayerStyle>) => void;
  onStyleCommit?: (partial: Partial<LayerStyle>) => Promise<boolean>;
  onTooltip: (tooltip: string[] | null) => void;
  onPopup: (popup: string[] | null) => void;
  onViz: (viz: LayerViz) => void;
  onVizPreview?: (
    viz: LayerViz,
    field: HeatmapControlField,
  ) => void;
  onVizCommit?: (
    viz: LayerViz,
    field: HeatmapControlField,
  ) => Promise<boolean>;
  onAggregationPreview?: (viz: AggregatedViz) => void;
  onAggregationCommit?: (viz: AggregatedViz) => Promise<boolean>;
  onAggregatedFillPreview?: (fill: FillPaint) => void;
  onAggregatedFillCommit?: (fill: FillPaint) => Promise<boolean>;
  /** Cell height is appearance-only (field fix): previews repaint the
   * held cells live; commit persists without a render refetch. */
  onElevationPreview?: (elevation: CellElevation) => void;
  onElevationCommit?: (elevation: CellElevation) => Promise<boolean>;
  /** Arc/line/cluster appearance previews: height, target
   * color, and cluster radius draft live and commit without a refetch. */
  onOdPreview?: (viz: OdViz | ClusterViz) => void;
  onOdCommit?: (viz: OdViz | ClusterViz) => Promise<boolean>;
  onQueryPreviewStart?: () => void;
  onFilters: (filters: LayerFilter[]) => Promise<boolean>;
  onFilterPreview?: (filters: LayerFilter[]) => void;
  onFilterPreviewEnd?: (accepted: boolean) => void;
  /** The map's docked timeline + dock handlers, forwarded to
   * the filter section's time rows. */
  /** Current camera tilt in degrees — the fine pitch
   * control renders and writes through onPitch. */
  pitch?: number;
  onPitch?: (deg: number) => void;
  timeline?: MapTimeline | null;
  onDock?: (field: string) => void;
  onUndock?: () => void;
  /** Live filtering, forwarded to the filter section: which
   * fields the canvas enforces, and the mid-drag preview channel. */
  liveFields?: string[];
  onLivePreview?: (field: string, range: [number, number]) => void;
  onLivePreviewStart?: () => void;
  onLivePreviewEnd?: (accepted: boolean) => void;
}


const VIZ_TYPES: {
  key: LayerViz["type"];
  icon: React.ReactNode;
}[] = [
  { key: "points", icon: <VizPointsIcon /> },
  { key: "arc", icon: <VizArcIcon /> },
  { key: "line", icon: <VizLineIcon /> },
  { key: "cluster", icon: <VizClusterIcon /> },
  { key: "icon", icon: <VizIconIcon /> },
  { key: "hexbin", icon: <VizHexbinIcon /> },
  { key: "grid", icon: <VizGridIcon /> },
  { key: "heatmap", icon: <VizHeatmapIcon /> },
];

/** Fresh scale ranges when a size channel first goes data-driven (px). */
const DEFAULT_RADIUS_RANGE: [number, number] = [4, 28];
const DEFAULT_WIDTH_RANGE: [number, number] = [1, 8];

/** First target color when the O→D gradient turns on — the
 * violet the source ramp ends on in the design reference. */
const DEFAULT_TARGET_COLOR = { r: 122, g: 78, b: 147, a: 1 };

export function StylePanel({
  layer,
  render,
  labelCount,
  onStyle,
  onStylePreview,
  onStyleCommit,
  onTooltip,
  onPopup,
  onViz,
  onVizPreview,
  onVizCommit,
  onAggregationPreview,
  onAggregationCommit,
  onAggregatedFillPreview,
  onAggregatedFillCommit,
  onElevationPreview,
  onElevationCommit,
  onOdPreview,
  onOdCommit,
  onQueryPreviewStart,
  onFilters,
  onFilterPreview,
  onFilterPreviewEnd,
  pitch = 0,
  onPitch,
  timeline = null,
  onDock,
  onUndock,
  liveFields,
  onLivePreview,
  onLivePreviewStart,
  onLivePreviewEnd,
}: StylePanelProps) {
  const {
    busy, channelError, dismissChannelError, classify, resolveScale, style, viz, kind,
    patch, fill, setFillPaint, previewFillPaint, commitFillPaint, strokePartial,
    setStrokePaint, stylingFields, filterableFields, numericBase, numericStyling, od,
    odViz, odColumns, tiled, odOptions, fetchStats, switchViz, patchAggregation,
    previewAggregation, commitAggregation, changeAggregateFn, patchElevation,
    changeElevationFn, changeHeightBy, extrudes, label, setLabelAttribute, setCellLabels,
  } = useStyleEditing({
    layer, render, onStyle, onStylePreview, onStyleCommit, onViz, onAggregatedFillPreview,
    onAggregatedFillCommit, onAggregationPreview, onAggregationCommit,
  });

  const aggregated = isAggregated(viz);
  const heatmap = viz.type === "heatmap";

  // Which size channels apply (geometry-aware, cells stay constant):
  // radius for point results — icons size the same way — width for
  // line/polygon strokes.
  const sizableRadius =
    (viz.type === "points" || viz.type === "icon") &&
    (kind === "point" || kind === "mixed" || kind === null);
  const sizableWidth =
    !aggregated &&
    !heatmap &&
    (kind === "line" || kind === "polygon" || kind === "mixed" || od);
  const sections = panelSections(kind, viz);

  return (
    <LayerFields layer={layer}><div className={styles.panel}>
      <PanelFailureNotes
        renderError={render && !render.ok ? (render.error ?? null) : null}
        channelError={channelError}
        onDismissChannelError={dismissChannelError}
      />

      {/* Visualization (type grid on every layer): unsupported tiles
          disable with a reason; opacity stays last. */}
      <CollapsibleSection layerId={layer.id} name="viz" label="Visualization" owns={sections.viz}>
        <div className={styles.segments}>
          {VIZ_TYPES.map((t) => {
            // A non-points viz renders cells/paths, but its BASE stays
            // point data — the geometry tile and the point-family tiles
            // describe the base, not the current render.
            const baseKind = viz.type === "points" ? kind : "point";
            const face =
              { ...t, label: DRAWN_AS[t.key], ...(t.key === "points" ? geometryTile(baseKind) : null) };
            const state = vizTile(kind, t.key, {
              tiled,
              odPossible: odPossible(odColumns),
              pointBase: viz.type !== "points",
            });
            return (
              <button
                key={t.key}
                className={styles.segment}
                data-active={viz.type === t.key}
                disabled={!state.available}
                data-hint={state.available ? undefined : state.reason}
                data-hint-always={state.available ? undefined : ""}
                aria-describedby={
                  state.available ? undefined : `viz-reason-${t.key}`
                }
                onClick={() => switchViz(t.key)}
              >
                {face.icon}
                {face.label}
                {!state.available && state.reason && (
                  <span id={`viz-reason-${t.key}`} hidden>
                    {state.reason}
                  </span>
                )}
              </button>
            );
          })}
        </div>

        {aggregated && (
          <>
            <SelectRow
              label="Show" field="viz.aggregate.fn"
              name="Aggregate function"
              value={viz.aggregate.fn}
              onChange={changeAggregateFn}
            >
              <option value="count">Count of points</option>
              {numericBase.length > 0 && (
                <>
                  <option value="sum">Sum</option>
                  <option value="avg">Average</option>
                  <option value="min">Minimum</option>
                  <option value="max">Maximum</option>
                </>
              )}
            </SelectRow>
            {viz.aggregate.fn !== "count" && (
              <SelectRow
                label="of" field="viz.aggregate.attribute"
                name="Aggregate attribute"
                value={viz.aggregate.attribute}
                onChange={(value) =>
                  patchAggregation({
                    aggregate: {
                      fn: viz.aggregate.fn as Exclude<
                        Aggregate["fn"],
                        "count"
                      >,
                      attribute: value,
                    },
                  })
                }
              >
                {numericBase.map((f) => (
                  <option key={f.name} value={f.name}>
                    {f.name}
                  </option>
                ))}
              </SelectRow>
            )}
            <CellSizeRow
              cellKm={viz.cellKm}
              min={viz.type === "hexbin" ? HEX_CELL_KM.min : GRID_CELL_KM.min}
              max={viz.type === "hexbin" ? HEX_CELL_KM.max : GRID_CELL_KM.max}
              onChange={(cellKm) => patchAggregation({ cellKm })}
              onPreviewStart={onQueryPreviewStart}
              onPreview={
                onAggregationPreview
                  ? (cellKm) => previewAggregation({ cellKm })
                  : undefined
              }
              onCommit={
                onAggregationCommit
                  ? (cellKm) => commitAggregation({ cellKm })
                  : undefined
              }
            />

            {/* Extrusion: cells rise by an aggregate — color and height
                can encode different things. */}
            <SwitchRow
              className={styles.checkRow}
                checked={viz.elevation !== undefined}
                onChange={(e) =>
                  patchElevation(
                    e.target.checked
                      ? {
                          aggregate: { fn: "count" },
                          height: ELEVATION_HEIGHT.default,
                        }
                      : undefined,
                  )
                }
              label={<>Extrude cells (3D)<UnsavedField field="viz.elevation?" /></>}
            />
            {viz.elevation && (
              <>
                <SelectRow
                  label="Height by" field="viz.elevation.aggregate.fn"
                  name="Cell height function"
                  value={viz.elevation.aggregate.fn}
                  onChange={changeElevationFn}
                >
                  <option value="count">Count of points</option>
                  {numericBase.length > 0 && (
                    <>
                      <option value="sum">Sum</option>
                      <option value="avg">Average</option>
                      <option value="min">Minimum</option>
                      <option value="max">Maximum</option>
                    </>
                  )}
                </SelectRow>
                {viz.elevation.aggregate.fn !== "count" && (
                  <SelectRow
                    label="of" field="viz.elevation.aggregate.attribute"
                    name="Cell height attribute"
                    value={viz.elevation.aggregate.attribute}
                    onChange={(value) =>
                      patchElevation({
                        ...viz.elevation!,
                        aggregate: {
                          fn: viz.elevation!.aggregate.fn as Exclude<
                            Aggregate["fn"],
                            "count"
                          >,
                          attribute: value,
                        },
                      })
                    }
                  >
                    {numericBase.map((f) => (
                      <option key={f.name} value={f.name}>
                        {f.name}
                      </option>
                    ))}
                  </SelectRow>
                )}
                <SliderRow
                  label="Max height" field="viz.elevation.height"
                  min={ELEVATION_HEIGHT.min}
                  max={ELEVATION_HEIGHT.max}
                  step={100}
                  value={viz.elevation.height}
                  onChange={(height) =>
                    patchElevation({ ...viz.elevation!, height })
                  }
                  onPreview={
                    onElevationPreview
                      ? (height) =>
                          onElevationPreview({ ...viz.elevation!, height })
                      : undefined
                  }
                  onCommit={
                    onElevationCommit
                      ? (height) =>
                          onElevationCommit({ ...viz.elevation!, height })
                      : undefined
                  }
                />
              </>
            )}
          </>
        )}

        {/* Polygon extrusion: features rise by an attribute. */}
        {kind === "polygon" && viz.type === "points" && (
          <>
            <SelectRow
              label="Height by" field={["style.heightBy?", "style.heightBy.attribute"]}
              name="Height attribute"
              value={style.heightBy?.attribute ?? ""}
              disabled={busy}
              onChange={(value) => void changeHeightBy(value)}
            >
              <option value="">None (flat)</option>
              {numericBase.map((f) => (
                <option key={f.name} value={f.name}>
                  {f.name}
                </option>
              ))}
            </SelectRow>
            {style.heightBy && (
              <SliderRow
                label="Max height" field="style.heightBy.range"
                min={ELEVATION_HEIGHT.min}
                max={ELEVATION_HEIGHT.max}
                step={100}
                value={style.heightBy.range[1]}
                onChange={(h) =>
                  patch({ heightBy: { ...style.heightBy!, range: [0, h] } })
                }
                onPreview={
                  onStylePreview
                    ? (h) =>
                        onStylePreview({
                          heightBy: { ...style.heightBy!, range: [0, h] },
                        })
                    : undefined
                }
                onCommit={
                  onStyleCommit
                    ? (h) =>
                        onStyleCommit({
                          heightBy: { ...style.heightBy!, range: [0, h] },
                        })
                    : undefined
                }
              />
            )}
          </>
        )}

        {/* Fine pitch control — lives with the elevation settings; the
            stage-stack tilt button is the coarse toggle. */}
        {extrudes && onPitch && (
          <SliderRow
            label="Pitch"
            min={0}
            max={60}
            step={1}
            value={pitch}
            onChange={onPitch}
          />
        )}

        {odViz && (
          <>
            {(["origin", "dest"] as const).map((end) => (
              <SelectRow
                key={end}
                label={end === "origin" ? "Origin" : "Destination"} field={`viz.${end}`}
                name={`${end === "origin" ? "Origin" : "Destination"} field`}
                value={endpointKey(odViz[end])}
                onChange={(value) =>
                  onViz({ ...odViz, [end]: endpointFromKey(value) })
                }
              >
                <option value="" disabled>
                  Choose a field…
                </option>
                {odOptions(odViz[end]).map((c) => (
                  <option key={endpointKey(c)} value={endpointKey(c)}>
                    {endpointLabel(c)}
                  </option>
                ))}
              </SelectRow>
            ))}
            {odViz.type === "arc" && (
              <SliderRow
                label="Arc height" field="viz.height"
                value={odViz.height}
                min={ARC_HEIGHT.min}
                max={ARC_HEIGHT.max}
                step={0.05}
                onChange={(height) => onViz({ ...odViz, height })}
                onPreview={
                  onOdPreview
                    ? (height) => onOdPreview({ ...odViz, height })
                    : undefined
                }
                onCommit={
                  onOdCommit
                    ? (height) => onOdCommit({ ...odViz, height })
                    : undefined
                }
              />
            )}
            <SwitchRow
              className={styles.checkRow}
                checked={odViz.targetColor !== undefined}
                onChange={(e) => {
                  const next = { ...odViz };
                  if (e.target.checked) next.targetColor = DEFAULT_TARGET_COLOR;
                  else delete next.targetColor;
                  onViz(next);
                }}
              label={<>Blend toward a target color<UnsavedField field="viz.targetColor?" /></>}
            />
            {odViz.targetColor && (
              <ColorRow
                label="Target" field="viz.targetColor"
                color={odViz.targetColor}
                onChange={(targetColor) => onViz({ ...odViz, targetColor })}
              />
            )}
          </>
        )}

        {viz.type === "icon" && (
          // Extracted with (the at-touch slice): the Maki grid and the
          // Custom reveal live in their own module.
          <IconPicker viz={viz} onViz={onViz} />
        )}

        {viz.type === "cluster" && (
          <>
            <SliderRow
              label="Cluster radius" field="viz.radiusPx"
              value={viz.radiusPx}
              min={CLUSTER_RADIUS_PX.min}
              max={CLUSTER_RADIUS_PX.max}
              step={1}
              onChange={(radiusPx) => onViz({ ...viz, radiusPx })}
              onPreview={
                onOdPreview
                  ? (radiusPx) => onOdPreview({ ...viz, radiusPx })
                  : undefined
              }
              onCommit={
                onOdCommit
                  ? (radiusPx) => onOdCommit({ ...viz, radiusPx })
                  : undefined
              }
            />
            <SelectRow
              label="Color by" field="viz.color"
              name="Cluster color function"
              value={viz.color === "fixed" ? "fixed" : viz.color.fn}
              onChange={(value) => {
                  if (value === "fixed") {
                    onViz({ ...viz, color: "fixed" });
                  } else if (value === "count") {
                    onViz({ ...viz, color: { fn: "count" } });
                  } else {
                    const current =
                      viz.color !== "fixed" && viz.color.fn !== "count"
                        ? viz.color.attribute
                        : undefined;
                    const attribute = current ?? numericBase[0]?.name;
                    if (!attribute) return;
                    onViz({
                      ...viz,
                      color: {
                        fn: value as Exclude<Aggregate["fn"], "count">,
                        attribute,
                      },
                    });
                  }
              }}
            >
              <option value="fixed">Fixed color</option>
              <option value="count">Point count</option>
              {numericBase.length > 0 && (
                <>
                  <option value="sum">Sum</option>
                  <option value="avg">Average</option>
                  <option value="min">Minimum</option>
                  <option value="max">Maximum</option>
                </>
              )}
            </SelectRow>
            {viz.color !== "fixed" && viz.color.fn !== "count" && (
              <SelectRow
                label="of"
                name="Cluster color attribute"
                value={viz.color.attribute}
                onChange={(value) =>
                  onViz({
                    ...viz,
                    color: {
                      fn: (viz.color as Exclude<ClusterViz["color"], "fixed">)
                        .fn as Exclude<Aggregate["fn"], "count">,
                      attribute: value,
                    },
                  })
                }
              >
                {numericBase.map((f) => (
                  <option key={f.name} value={f.name}>
                    {f.name}
                  </option>
                ))}
              </SelectRow>
            )}
            {viz.color === "fixed" && (
              <ColorRow
                label="Color" field="style.fill"
                name="Cluster color"
                color={
                  style.fill.type === "constant"
                    ? style.fill.color
                    : representativeColor(style)
                }
                onChange={(color) =>
                  patch({ fill: { type: "constant", color } })
                }
              />
            )}
            <SwitchRow
              className={styles.checkRow}
                checked={viz.showCounts}
                onChange={(e) =>
                  onViz({ ...viz, showCounts: e.target.checked })
                }
              label={<>Show counts<UnsavedField field="viz.showCounts" /></>}
            />
          </>
        )}

        {heatmap && (
          <>
            <SliderRow
              label="Radius" field="viz.radiusPx"
              value={viz.radiusPx}
              min={HEATMAP_RADIUS_PX.min}
              max={HEATMAP_RADIUS_PX.max}
              step={1}
              onChange={(radiusPx) => onViz({ ...viz, radiusPx })}
              onPreview={
                onVizPreview
                  ? (radiusPx) =>
                      onVizPreview({ ...viz, radiusPx }, "radiusPx")
                  : undefined
              }
              onCommit={
                onVizCommit
                  ? (radiusPx) =>
                      onVizCommit({ ...viz, radiusPx }, "radiusPx")
                  : undefined
              }
            />
            <SliderRow
              label="Intensity" field="viz.intensity"
              value={viz.intensity}
              min={HEATMAP_INTENSITY.min}
              max={HEATMAP_INTENSITY.max}
              step={0.1}
              onChange={(intensity) => onViz({ ...viz, intensity })}
              onPreview={
                onVizPreview
                  ? (intensity) =>
                      onVizPreview({ ...viz, intensity }, "intensity")
                  : undefined
              }
              onCommit={
                onVizCommit
                  ? (intensity) =>
                      onVizCommit({ ...viz, intensity }, "intensity")
                  : undefined
              }
            />
            <SelectRow
              label="Weight" field="viz.weight"
              name="Heatmap weight attribute"
              value={viz.weight ?? ""}
              onChange={(value) => onViz({ ...viz, weight: value || null })}
            >
              <option value="">Each point counts 1</option>
              {numericBase.map((f) => (
                <option key={f.name} value={f.name}>
                  by {f.name}
                </option>
              ))}
            </SelectRow>
          </>
        )}

        {sizableRadius && (
          <SizeControl
            label={viz.type === "icon" ? "Icon size" : "Point size"} field={["style.pointRadius", "style.pointRadiusBy"]}
            fixed={style.pointRadius}
            fixedMin={1}
            fixedMax={100}
            fixedStep={1}
            rangeCap={200}
            scale={style.pointRadiusBy}
            fields={numericStyling}
            disabled={busy}
            defaultRange={DEFAULT_RADIUS_RANGE}
            resolveScale={resolveScale}
            onFixed={(pointRadius) =>
              patch({ pointRadius, pointRadiusBy: undefined })
            }
            onFixedPreview={
              onStylePreview
                ? (pointRadius) =>
                    onStylePreview({ pointRadius, pointRadiusBy: undefined })
                : undefined
            }
            onFixedCommit={
              onStyleCommit
                ? (pointRadius) =>
                    onStyleCommit({ pointRadius, pointRadiusBy: undefined })
                : undefined
            }
            onScale={(pointRadiusBy) => patch({ pointRadiusBy })}
          />
        )}
        <SliderRow
          label="Layer opacity" field="style.opacity"
          value={style.opacity}
          min={0}
          max={1}
          step={0.05}
          onChange={(opacity) => patch({ opacity })}
          onPreview={
            onStylePreview
              ? (opacity) => onStylePreview({ opacity })
              : undefined
          }
          onCommit={
            onStyleCommit
              ? (opacity) => onStyleCommit({ opacity })
              : undefined
          }
        />
      </CollapsibleSection>

      {/* Fill — lines have no area; heatmaps draw density, not fills;
          cluster bubbles pick their color in the cluster pane */}
      {kind !== "line" && !heatmap && viz.type !== "cluster" && (
        <CollapsibleSection layerId={layer.id} name="fill" label="Fill" owns={sections.fill}>
          <PaintControls
            paint={fill} field={aggregated ? "viz.fill" : "style.fill"}
            fields={stylingFields}
            disabled={busy}
            channel="Fill"
            constantFallback={DEFAULT_FILL}
            classify={classify}
            fetchStats={fetchStats}
            onPaint={setFillPaint}
            onPaintPreview={previewFillPaint}
            onPaintCommit={commitFillPaint}
          />
          <SliderRow
            label="Fill opacity" field="style.fillOpacity"
            value={style.fillOpacity}
            min={0}
            max={1}
            step={0.05}
            onChange={(fillOpacity) => patch({ fillOpacity })}
            onPreview={
              onStylePreview
                ? (fillOpacity) => onStylePreview({ fillOpacity })
                : undefined
            }
            onCommit={
              onStyleCommit
                ? (fillOpacity) => onStyleCommit({ fillOpacity })
                : undefined
            }
          />
        </CollapsibleSection>
      )}

      {/* Stroke — heatmaps have none, icon glyphs are solid marks,
          cluster bubbles keep their white ring; aggregated cells keep a
          constant outline */}
      {!heatmap && viz.type !== "icon" && viz.type !== "cluster" && (
        <CollapsibleSection
          layerId={layer.id} name="stroke" owns={sections.stroke}
          label={kind === "line" ? "Stroke" : "Outline"}
        >
          {extrudes ? (
            // deck.gl draws no outlines on extruded geometry — dead controls
            // would just confuse (field fix). The settings stay put and
            // come back when the shapes flatten.
            <p className={styles.sectionHint}>
              Outlines don&apos;t render on extruded shapes. Turn 3D off to
              edit them.
            </p>
          ) : aggregated ? (
            <ColorRow
              label="Color" field="style.stroke"
              name="Outline color"
              color={style.stroke}
              onChange={(stroke) => patch({ stroke })}
            />
          ) : (
            <PaintControls
              paint={style.strokeBy ?? { type: "constant", color: style.stroke }} field={["style.stroke", "style.strokeBy"]}
              fields={stylingFields}
              disabled={busy}
              channel="Outline"
              constantFallback={style.stroke}
              classify={classify}
              fetchStats={fetchStats}
              onPaint={setStrokePaint}
              onPaintPreview={(p) => onStylePreview?.(strokePartial(p))}
              onPaintCommit={(p) =>
                onStyleCommit?.(strokePartial(p)) ?? Promise.resolve(false)
              }
            />
          )}
          {!extrudes && sizableWidth && (
            <SizeControl
              label="Width" field={["style.strokeWidth", "style.strokeWidthBy"]}
              fixed={style.strokeWidth}
              fixedMin={0}
              fixedMax={20}
              fixedStep={0.5}
              rangeCap={40}
              scale={style.strokeWidthBy}
              fields={numericStyling}
              disabled={busy}
              defaultRange={DEFAULT_WIDTH_RANGE}
              resolveScale={resolveScale}
              onFixed={(strokeWidth) =>
                patch({ strokeWidth, strokeWidthBy: undefined })
              }
              onFixedPreview={
                onStylePreview
                  ? (strokeWidth) =>
                      onStylePreview({
                        strokeWidth,
                        strokeWidthBy: undefined,
                      })
                  : undefined
              }
              onFixedCommit={
                onStyleCommit
                  ? (strokeWidth) =>
                      onStyleCommit({
                        strokeWidth,
                        strokeWidthBy: undefined,
                      })
                  : undefined
              }
              onScale={(strokeWidthBy) => patch({ strokeWidthBy })}
            />
          )}
          {!extrudes && !sizableWidth && (
            <SliderRow
              label="Width" field="style.strokeWidth"
              value={style.strokeWidth}
              min={0}
              max={20}
              step={0.5}
              onChange={(strokeWidth) => patch({ strokeWidth })}
              onPreview={
                onStylePreview
                  ? (strokeWidth) => onStylePreview({ strokeWidth })
                  : undefined
              }
              onCommit={
                onStyleCommit
                  ? (strokeWidth) => onStyleCommit({ strokeWidth })
                  : undefined
              }
            />
          )}
          {!extrudes && (
            <SliderRow
              label="Stroke opacity" field="style.strokeOpacity"
              value={style.strokeOpacity}
              min={0}
              max={1}
              step={0.05}
              onChange={(strokeOpacity) => patch({ strokeOpacity })}
              onPreview={
                onStylePreview
                  ? (strokeOpacity) => onStylePreview({ strokeOpacity })
                  : undefined
              }
              onCommit={
                onStyleCommit
                  ? (strokeOpacity) => onStyleCommit({ strokeOpacity })
                  : undefined
              }
            />
          )}
        </CollapsibleSection>
      )}

      {/* Labels — heatmaps have no discrete unit to label */}
      {!heatmap && (
        <CollapsibleSection layerId={layer.id} name="label" label="Label" owns={sections.label}>
          <LabelSection
            label={label}
            aggregated={aggregated}
            tiled={tiled}
            stylingFields={stylingFields}
            numericFields={numericStyling}
            count={labelCount ?? null}
            setCellLabels={setCellLabels}
            setLabelAttribute={setLabelAttribute}
            patch={patch}
            onStylePreview={onStylePreview}
            onStyleCommit={onStyleCommit}
          />
        </CollapsibleSection>
      )}

      {/* Filters — refine the result; SQL stays the truth */}
      <FilterSection
        layer={layer}
        fields={filterableFields}
        onFilters={onFilters}
        onQueryPreview={onFilterPreview}
        onQueryPreviewStart={onQueryPreviewStart}
        onQueryPreviewEnd={onFilterPreviewEnd}
        timeline={timeline}
        onDock={onDock}
        onUndock={onUndock}
        liveFields={liveFields}
        onLivePreview={onLivePreview}
        onLivePreviewStart={onLivePreviewStart}
        onLivePreviewEnd={onLivePreviewEnd}
      />

      {/* Tooltip and pop-up fields — extracted to their own module
          slice; heatmaps are neither hoverable nor clickable, so the
          sections only exist off-heatmap. */}
      {!heatmap && (
        <HoverFieldsSections
          layer={layer}
          fields={stylingFields}
          onTooltip={onTooltip}
          onPopup={onPopup}
        />
      )}

    </div></LayerFields>
  );
}
