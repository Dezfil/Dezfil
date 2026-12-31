"use client";

import {
  useCallback,
  useMemo,
  useRef,
  type ComponentProps,
  type CSSProperties,
  type Dispatch,
  type ReactNode,
  type Ref,
  type SetStateAction,
} from "react";
import dynamic from "next/dynamic";
import type { MapWithLayers } from "@/lib/metadata/maps";
import type { Bounds } from "@/lib/geo-bounds";
import type { Corner } from "@/lib/corners";
import type { EffectiveBasemap } from "@/lib/basemap-effective";
import { BASEMAP_FALLBACKS } from "@/lib/basemap";
import { formatCoords } from "@/lib/map-status";
import type { Theme } from "@/components/theme";
import type { MapCanvas as MapCanvasComponent } from "../map/MapCanvas";
import { BasemapCredit } from "../map/BasemapCredit";
import { ClosedTimeline, tellHeight, type TimeFilterActions } from "../map/ClosedTimeline";
import { drawnTogether } from "../map/drawn-ends";
import { LegendPanel, type LegendTextTarget } from "../map/LegendPanel";
import { TimelineBar } from "../map/TimelineBar";
import { TooltipsShown, useTooltipChoice } from "../map/tooltips";
import { useTimeFilterLines } from "../map/use-time-filter-lines";
import { WidgetRail } from "../widgets/WidgetRail";
import { SettleStatus } from "../widgets/SettleStatus";
import { answerWords } from "../widgets/answer-words";
import widgetStyles from "../widgets/Widgets.module.css";
import { BuilderLegendCorners } from "./BuilderLegendCorners";
import { CornerDrag } from "./CornerDrag";
import { coversTimeline, stageCovers } from "./phone/sheet-stops";
import { openingView, type PhoneSheet } from "./phone/use-phone-sheet";
import { StatusBar } from "./StatusBar";
import { useHeld } from "../document-states/use-held";
import { useUnsavedMap } from "./unsaved/marks";
import { useWaits } from "./unsaved/use-waits";
import type { MapPresentationState } from "./use-map-presentation";
import styles from "./MapBuilder.module.css";

const MapCanvas = dynamic(
  () => import("../map/MapCanvas").then((m) => m.MapCanvas),
  { ssr: false, loading: () => <div className={styles.canvasLoading} /> },
);

type CanvasProps = ComponentProps<typeof MapCanvasComponent>;

/** Fit's margin on a phone, where its own would take a third of the width. */
const PHONE_FIT_MARGIN = 24;

/** The author's legend: dragged between corners, its text opening the
 * Legend tab, its labels edited in place. Absent, the legend only reads. */
export interface LegendEditing {
  dragPreview: Corner | null;
  onPreview: Dispatch<SetStateAction<Corner | null>>;
  onDrop: (corner: Corner) => void;
  onTextClick: (target: LegendTextTarget) => void;
  onLabelEdit: (layerId: string, line: string, value: string | null) => void;
}

/** The author's widget card actions: open the editor, delete, reorder. */
export interface WidgetCardActions {
  onOptions: (widgetId: string) => void;
  onDelete: (widgetId: string) => void;
  onReorder: (visibleIds: string[]) => void;
}

/** What authoring hangs on the canvas: drawing's feature pick, viewport
 * persistence, the style panel's label counts and the basemap tab's
 * groups, and the camera handle for the draw overlay. */
export interface CanvasAuthoring {
  onFeaturePick?: CanvasProps["onFeaturePick"];
  onViewportChange?: CanvasProps["onViewportChange"];
  onLabelCounts?: CanvasProps["onLabelCounts"];
  onBasemapGroups?: CanvasProps["onBasemapGroups"];
  onCameraHandle?: CanvasProps["onZoomHandle"];
  /** The tone the canvas paints labels for, as it actually drew. */
  onLabelTone?: CanvasProps["onLabelTone"];
}

/**
 * The map as the builder shows it, drawn from `useMapPresentation`: the
 * full-viewport map layer with its basemap, and the card over it with the
 * docked timeline, the legend, the widget rail, the settle notes, the
 * basemap credit and the status pill. Out of `MapBuilder.tsx` under the
 * decomposition rule, whole and in the same order, so the builder renders
 * exactly as it did.
 *
 * Mountable on its own with a reader's data: every authoring part is an
 * optional prop (the legend's editing, the widget cards' actions, the
 * canvas's authoring callbacks), and the host's own furniture enters
 * through two slots, `overlay` first over the map and `controls` before
 * the credit, so sibling rules in the stylesheet keep their order, and
 * through `lead`, which heads the top-left corner, above a legend there.
 */
export const MapPresentation = drawnTogether(function MapPresentation({
  stage,
  map,
  basemap,
  theme,
  stageEdges,
  fitBounds,
  timeline,
  timeFilters,
  audience,
  ask,
  windowRef,
  overlay,
  controls,
  lead,
  legend: legendEditing,
  widgetActions: widgetEditing,
  canvas,
  phone = null,
}: {
  stage: MapPresentationState;
  map: MapWithLayers;
  /** The effective basemap: style, kind, credit, custom or not. */
  basemap: EffectiveBasemap;
  /** The canvas fallback colour follows the theme. */
  theme: Theme;
  /** The stage's two edges, the camera's padding and the stage's mark. */
  stageEdges: { left: number; right: number };
  fitBounds: Bounds | null;
  /** The docked timeline's bar, or null when nothing is docked. */
  timeline: ComponentProps<typeof TimelineBar> | null;
  /** The author's ways back from a closed timeline. With them the map says
   * which dates show while a time filter holds others back. */
  timeFilters?: TimeFilterActions;
  /** Authors keep raw failure detail; readers get the catalogue prose. */
  audience: "author" | "reader";
  /** Whom to ask for what only the map's owner can open; the builder keeps
   * it for the whole page. */
  ask?: string | null;
  /** The map window, the box the host measures as the current view. */
  windowRef?: Ref<HTMLDivElement>;
  overlay?: ReactNode;
  controls?: ReactNode;
  /** The host's notes on the top-left line, above a top-left legend. */
  lead?: ReactNode;
  legend?: LegendEditing;
  widgetActions?: WidgetCardActions;
  canvas?: CanvasAuthoring;
  /** The builder's card on a phone: the map has the whole screen under it,
   * and what a wide window keeps in the map's corners is in the card. */
  phone?: PhoneSheet | null;
}) {
  // On a map that takes no more changes, its legend and widgets are as a
  // reader has them, once a label that is being typed is taken in.
  const waits = useWaits(), column = useRef<HTMLDivElement>(null), held = useHeld(waits, column, "[data-legend-label]");
  const legend = held ? undefined : legendEditing, widgetActions = held ? undefined : widgetEditing;
  const theirs = useUnsavedMap().ask, words = useMemo(() => answerWords(audience, ask ?? theirs), [audience, ask, theirs]);
  // The measured elements' setters, taken out once: they are handed to
  // `ref`, and a ref read off the state object would make the whole
  // object a ref to the compiler.
  const {
    setTimelineDockEl,
    setBottomLeftCornerEl,
    setBottomRightCornerEl,
    setWidgetStackEl,
    setCardsEl,
    setCreditEl,
  } = stage;
  // The strip stands over the status pill, or where that is hidden at the
  // foot: a fit measures it.
  const timelineDock = useRef<HTMLDivElement | null>(null);
  const lines = useTimeFilterLines(timeFilters ? map : null);
  const docked = timeline !== null || lines.length > 0;
  const [tooltips] = useTooltipChoice();
  const holdTimelineDock = useCallback((el: HTMLDivElement) => {
    timelineDock.current = el;
    setTimelineDockEl(el);
    const release = tellHeight(el);
    return () => {
      release();
      timelineDock.current = null;
      setTimelineDockEl(null);
    };
  }, [setTimelineDockEl]);
  return (
    <>
      {/* The map itself: rendered full-viewport at all times and
          clipped to the card's window, so fullscreen and the dock
          animate the clip — never the canvas size — and no tile
          re-layout can shake the view. The card insets ride along as
          persistent view padding; fullscreen keeps them on purpose, so
          entering it moves not a single map pixel. */}
      <div className={styles.mapLayer} data-map-layer data-stage-edge={`${stageEdges.left}:${stageEdges.right}`}>
        <TooltipsShown value={tooltips}>
          <MapCanvas
            basemapUrl={basemap.url}
            basemapLayers={map.basemapLayers}
            basemapKind={basemap.kind}
            layers={stage.stagedLayers}
            onFeaturePick={canvas?.onFeaturePick}
            initialViewport={openingView(map.viewport, phone)}
            onViewportChange={canvas?.onViewportChange}
            fitBounds={fitBounds}
            flyTo={stage.flyTo}
            searchMarker={stage.searchMarker}
            onSearchMarkerDismiss={stage.dismissSearchMarker}
            onStatus={stage.statusChannel.emit}
            onInitialWebGLFailure={stage.onCanvasFailed}
            onLabelCounts={canvas?.onLabelCounts}
            onBasemapGroups={canvas?.onBasemapGroups}
            customBasemap={basemap.custom}
            fallbackColor={BASEMAP_FALLBACKS[theme]}
            liveFilters={stage.canvasDims}
            onLiveRangeSetter={stage.live.onLiveRangeSetter}
            onHeatmapPreviewSetter={stage.onHeatmapPreviewSetter}
            timelineOpen={docked && !(phone && coversTimeline(phone))}
            timelineDock={timelineDock}
            onZoomHandle={(handle) => {
              stage.onCameraHandle(handle);
              canvas?.onCameraHandle?.(handle);
            }}
            onBearingChange={stage.setBearing}
            onPitchChange={stage.setPitch}
            // The workspace's labels draw in its own face, Inter, and follow
            // the basemap's tone, the theme's where its tone is not known.
            labels={{ face: "inter", tone: basemap.labelTone, theme }}
            onLabelTone={canvas?.onLabelTone}
            // As the status bar under the map writes them.
            writePlace={formatCoords}
            fitMargin={phone ? PHONE_FIT_MARGIN : undefined}
            padding={stageCovers(phone, stageEdges)}
          />
        </TooltipsShown>
      </div>

      <div
        ref={column}
        className={styles.canvasCol}
        data-cards={(stage.railVisible && !phone) || undefined}
        data-docked={docked || undefined}
        style={stage.dockStart === null ? undefined : ({ "--foot-start": `${stage.dockStart}px` } as CSSProperties)}
      >
        {/* The export card's "current view" measures THIS box — the map
            window the author actually sees (the map layer behind it is
            full-viewport and merely clip-pathed). */}
        <div className={styles.canvas} data-drag-canvas ref={windowRef}>
          {overlay}
          {/* The docked timeline: bottom-center, over the map, between
              the corner overlays and beside the widget cards. A closed
              one leaves a line there while its dates are held back. */}
          {docked && (
            <div className={styles.timelineDock} data-lines={!timeline || undefined} ref={holdTimelineDock}>
              {timeFilters && lines.length > 0 && <ClosedTimeline lines={lines} waits={waits} {...timeFilters} />}
              {timeline && <TimelineBar {...timeline} onClose={waits === null ? timeline.onClose : undefined} />}
            </div>
          )}
          {!phone && <BuilderLegendCorners
            legendCorner={stage.legendCorner}
            legendDocked={stage.legendDocked}
            legendLayers={stage.legendLayers}
            dragPreview={legend?.dragPreview ?? null}
            onPreview={legend?.onPreview}
            onDrop={legend?.onDrop}
            onTextClick={legend?.onTextClick}
            onLabelEdit={legend?.onLabelEdit}
            bottomLeftRef={setBottomLeftCornerEl}
            bottomRightRef={setBottomRightCornerEl}
            cornerLift={stage.cornerLift}
            creditLift={stage.creditLift}
            statusPillHidden={stage.statusPillHidden}
            lead={lead}
          />}
          {/* The widget rail: the dashboard column on the stage's right
              edge. Cards drag to reorder; each carries a ⋮ menu; a
              right-corner legend docks in and drags back out. */}
          {stage.railVisible && !phone && (
            <WidgetRail
              widgets={stage.visibleWidgets}
              widgetsOnlyRef={setWidgetStackEl}
              railRef={setCardsEl}
              values={stage.dash.values}
              valuesState={stage.dash.valuesState}
              words={words}
              onRetryValues={stage.dash.retryValues}
              selections={stage.dash.selections}
              onToggleCategory={stage.dash.toggleCategory}
              onBrush={stage.dash.brushRange}
              onClear={stage.dash.clearSelection}
              onOptions={widgetActions?.onOptions}
              onDelete={widgetActions?.onDelete}
              onReorder={widgetActions?.onReorder}
            >
              {stage.legendDocked && (
                <div data-no-dnd>
                  {legend ? (
                    <CornerDrag
                      corner={stage.legendCorner}
                      onPreview={legend.onPreview}
                      onDrop={legend.onDrop}
                    >
                      <LegendPanel
                        layers={stage.legendLayers}
                        docked={stage.legendPlacement.width === "rail"}
                        onTextClick={legend.onTextClick}
                        onLabelEdit={legend.onLabelEdit}
                      />
                    </CornerDrag>
                  ) : (
                    <LegendPanel
                      layers={stage.legendLayers}
                      docked={stage.legendPlacement.width === "rail"}
                    />
                  )}
                </div>
              )}
            </WidgetRail>
          )}
          {stage.dash.hint && !phone && <div className={widgetStyles.hint}>{stage.dash.hint}</div>}
          <SettleStatus
            states={stage.dash.settleStates}
            layerNames={Object.fromEntries(
              map.layers.map((l) => [l.id, l.name]),
            )}
            words={words}
            onRetry={stage.dash.retrySettle}
            layersLoading={stage.layersLoading}
          />
          {controls}
          {/* The basemap credit, tucked in the map's lower right — out of
              the status pill, which has no room to spare. */}
          <div
            className={styles.mapCredit}
            ref={setCreditEl}
            data-map-credit
            data-lift={stage.creditLift && !phone ? "" : undefined}
          >
            <BasemapCredit lines={basemap.attribution} />
          </div>
        </div>
        {/* Status pill: floats bottom-center inside the map card. */}
        {!stage.statusPillHidden && !phone && (
          <StatusBar
            channel={stage.statusChannel}
            records={stage.widgetRecords}
            recordsState={stage.dash.valuesState}
            credit={stage.creditEl}
            legend={stage.bottomLeftCornerEl}
            legendRight={stage.bottomRightCornerEl}
            cards={stage.cardsEl}
          />
        )}
      </div>
    </>
  );
});
