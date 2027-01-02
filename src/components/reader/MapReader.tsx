"use client";

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { usePathname } from "next/navigation";
import type { MapWithLayers } from "@/lib/metadata/maps";
import type { Bounds } from "@/lib/geo-bounds";
import type { AttributionLine, BasemapStyle } from "@/lib/basemap";
import { useTheme } from "@/components/theme";
import { contributePath, releasePath } from "../shell/path-model";
import { acceptedDocumentFacts } from "../accepted-document-facts";
import { PlainCrumbTail } from "../shell/PlainCrumbTail";
import { StageButton, StageStack } from "../map/StageStack";
import { TooltipButton, useTooltipChoice } from "../map/tooltips";
import { useScrollByKeyboard } from "../map/scroll-by-keyboard";
import { useStageRoom } from "../map/use-stage-room";
import type { CameraHandle } from "../map/camera-handle";
import { useAsync } from "../ui/AsyncState";
import { ErrorNote } from "../ui/ErrorNote";
import { StateChip } from "../ui/StateCard";
import { FitIcon, LockIcon } from "../ui/icons";
import { useOpensFramed } from "../map-opening";
import { MapOpening } from "../builder/BuilderFallback";
import { builderBasemap } from "../builder/builder-basemap";
import { layerFailureCopy, layerUnavailable } from "../builder/layer-failure";
import { MapPresentation } from "../builder/MapPresentation";
import { beingMade, fetchLayerRender, renderBounds, type LayerRenderData } from "../builder/render-data";
import { useStageEdges } from "../builder/use-stage-edge";
import { mapWidgetEndpoints, useMapPresentation } from "../builder/use-map-presentation";
import { useTimeline } from "../builder/use-timeline";
import { loadReader, type LayerAnswers, type LayerRenders } from "./load-reader";
import { useReaderWindow } from "./use-reader-window";
import type { PersonLabel } from "../sharing/people";
import { useSignedInSqlName } from "../sharing/signed-in";
import { askOwner } from "../document-states/ask-owner";
import { StandingCard } from "../document-states/StandingCard";
import styles from "./MapReader.module.css";

/**
 * A Viewer's map: the builder's own presentation of it (the map, its legend
 * and widgets, the docked timeline) inside the workspace shell, with zoom,
 * north and fit, and nothing that edits. The header names the map, so the
 * published viewer's title bar and credit are left out.
 *
 * Read-only by construction rather than by checks: the page chooses this
 * component from the reader's standing on the server, and nothing here can
 * write. Its reads are the map and its layers' renders; the presentation is
 * handed no authoring part, so the camera, a thumbnail, the legend, the
 * widgets and the timeline are never persisted from here; there are no
 * editing shortcuts to press and no lock to undo.
 */

interface BasemapProps {
  basemapUrl: string | null;
  basemapOverrideUrl: string | null;
  basemapOverrideAttribution: AttributionLine[];
  basemaps: BasemapStyle[];
}

export function MapReader({ mapId, ...basemap }: BasemapProps & { mapId: string }) {
  const { state, retry } = useAsync(() => loadReader(mapId), mapId);
  if (state.status !== "ready") return <MapOpening read={state} onAgain={retry} />;
  return <ReaderStage mapId={mapId} {...state.value} {...basemap} />;
}

/** Which layers stay blank for this reader. */
export function hiddenWords(names: readonly string[]): string {
  return names.length === 1 ? `${names[0]} is not available to you.`
    : names.length === 2 ? `${names[0]} and ${names[1]} are not available to you.` : `${names.length} layers are not available to you.`;
}

/** The map's buttons at the right, which the parts beside them keep clear of. */
function ReaderButtons({ children }: { children: ReactNode }) {
  const room = useStageRoom();
  return <div className={styles.stack} data-reader-stack="top-right" ref={room.hold("buttons")}>{children}</div>;
}

/** Whether every layer has answered, a failure being an answer too. */
const allAnswered = (map: MapWithLayers, renders: LayerRenders): boolean => map.layers.every((l) => l.id in renders);

/** Writes the reader never makes: the timeline's window, speed and dock
 * stay stored as the author left them. */
const keepStored = async () => false;
const keepLayer = async () => null;

export function ReaderStage({
  mapId,
  map: stored,
  projectId,
  answers,
  basemapUrl,
  basemapOverrideUrl,
  basemapOverrideAttribution,
  basemaps,
  besidePanel = false,
}: BasemapProps & {
  mapId: string;
  map: MapWithLayers;
  projectId: string | null;
  /** The layers' answers: the map stands at once, and each layer is on it
   * once its own is there. */
  answers: LayerAnswers;
  /** The stage stands beside a panel where the builder's inspector would
   * (a template's How it's made): it keeps the builder's edge, and the
   * page around it names it in the header and the path. */
  besidePanel?: boolean;
}) {
  const { theme } = useTheme();
  const [renders, setRenders] = useState<Record<string, LayerRenderData>>(answers.here);
  const rendersRef = useRef<Record<string, LayerRenderData>>(answers.here);
  // The map under the window the reader leaves its timeline at: the canvas,
  // the strip and a fit take the window from its layer, as in the builder,
  // where the map is saved with it.
  const { map, asked, leaveAt } = useReaderWindow(stored);
  const mapRef = useRef<MapWithLayers | null>(map);
  useEffect(() => {
    mapRef.current = map;
  }, [map]);
  const cameraRef = useRef<CameraHandle | null>(null);
  const [tooltips, showTooltips] = useTooltipChoice();
  // The first view is the saved one, or framed to the data while the map
  // has none of its own, as the builder's first load (map-opening.tsx). The
  // frame waits for the last layer, and then for the tiles still being made,
  // which do not say where they lie, unless the reader has moved the map by then.
  const framedOpening = useOpensFramed();
  const [fitBounds, setFitBounds] = useState<Bounds | null>(() => {
    const b = framedOpening && allAnswered(stored, answers.here) ? renderBounds(Object.values(answers.here)) : null;
    return b ? ([...b] as Bounds) : null;
  });
  const awaitsFrame = useRef<"answers" | "tiles" | null>(
    !framedOpening || fitBounds ? null : allAnswered(stored, answers.here) ? "tiles" : "answers");
  const [fitFailure, setFitFailure] = useState<string | null>(null);
  const fail = useCallback((_lane: "fit", message: string) => setFitFailure(message), []);
  const clearFailure = useCallback(() => setFitFailure(null), []);
  const endpoints = useMemo(() => mapWidgetEndpoints(mapId, null, asked), [mapId, asked]);
  const stage = useMapPresentation({
    map,
    renders,
    rendersRef,
    mapRef,
    endpoints,
    valuesUnder: asked && `${asked.min} ${asked.max}`,
    cameraRef,
    setFitBounds,
    fail,
    clearFailure,
    // The published viewer's calm: no status pill.
    statusPillHidden: true,
    // The reader lays the map out with the legend top left, the widgets
    // and the control stack top right; a corner the author chose stands.
    defaultLegendCorner: "top-left",
  });

  const show = useCallback((layerId: string, data: LayerRenderData) => {
    rendersRef.current = { ...rendersRef.current, [layerId]: data };
    setRenders((r) => ({ ...r, [layerId]: data }));
    const waits = awaitsFrame.current;
    if (waits === null || !allAnswered(stored, rendersRef.current)) return;
    const all = Object.values(rendersRef.current), b = renderBounds(all);
    if (all.some(beingMade) && (waits === "tiles" || !b)) {
      awaitsFrame.current = "tiles";
      return;
    }
    awaitsFrame.current = null;
    if (b && !cameraRef.current?.moved()) setFitBounds([...b]);
  }, [stored]);
  // Each layer as its first answer comes.
  useEffect(() => {
    const takeUp = () => {
      for (const [id, data] of Object.entries(answers.here)) if (!(id in rendersRef.current)) show(id, data);
    };
    takeUp();
    return answers.subscribe(takeUp);
  }, [answers, show]);
  const refreshLayer = useCallback(async (layerId: string) => show(layerId, await fetchLayerRender(layerId)), [show]);
  // Tiles still preparing when the page loaded: poll until they settle.
  useEffect(() => {
    const preparing = Object.values(renders)
      .filter(beingMade)
      .map((r) => r.layerId);
    if (preparing.length === 0) return;
    const timer = setTimeout(() => {
      for (const id of preparing) void refreshLayer(id);
    }, 2500);
    return () => clearTimeout(timer);
  }, [renders, refreshLayer]);

  // A docked timeline scrubs and plays for the reader; the window stays in
  // the browser, as on the published link.
  const timeline = useTimeline({
    map,
    patchMap: keepStored,
    patchLayer: keepLayer,
    preview: stage.live.preview,
  });
  const bar = timeline.bar
    ? { ...timeline.bar, onSettle: leaveAt(timeline.bar.extent), onSpeed: undefined, onClose: undefined }
    : null;

  // No inspector: the stage starts where the builder's inspector would.
  // Set before the first paint, so the stage never shows at the builder's
  // edges first and slides across, and before the edges are read (the read
  // waits a frame).
  useLayoutEffect(() => {
    if (besidePanel) return;
    document.body.setAttribute("data-map-reader", "");
    return () => document.body.removeAttribute("data-map-reader");
  }, [besidePanel]);
  const stageEdges = useStageEdges();

  // The shell's path: the map's name and, when the reader reaches it, its
  // project, whose segment leads home and carries the people mark.
  const pathname = usePathname();
  useEffect(() => {
    if (besidePanel) return;
    contributePath(pathname, { name: map.name, projectId });
    return () => releasePath(pathname);
  }, [pathname, map.name, projectId, besidePanel]);

  const broken = map.layers.filter((l) => {
    const r = renders[l.id];
    return l.visible && r !== undefined && !r.ok;
  });
  // Data that is not this reader's to see is no fault of the layer.
  const hidden = broken.filter((l) => layerUnavailable(renders[l.id]));
  const failed = broken.filter((l) => !hidden.includes(l));
  const said = useRef<HTMLDivElement>(null);
  useScrollByKeyboard(said, `${broken.map((l) => l.id).join(" ")} ${fitFailure ?? ""}`);
  const reader = useSignedInSqlName();
  const { owner = null, ownerDeactivated = false } = map as { owner?: PersonLabel; ownerDeactivated?: boolean };
  // A template belongs to nobody, and its page has its own way to a copy.
  const ask = besidePanel ? null : askOwner({ noun: "map", owner, reader, ownerDeactivated });
  const basemap = builderBasemap(map, {
    theme,
    basemapUrl,
    basemapOverrideUrl,
    basemapOverrideAttribution,
    basemaps,
  });

  return (
    <>
      {besidePanel ? null : (
        <PlainCrumbTail openMap facts={acceptedDocumentFacts(map)} name={map.name} owner={(map as { owner?: PersonLabel }).owner} />
      )}
      <MapPresentation
        stage={stage}
        map={map}
        basemap={basemap}
        theme={theme}
        stageEdges={stageEdges}
        fitBounds={fitBounds}
        timeline={bar}
        audience="reader"
        ask={ask}
        lead={
          !besidePanel || broken.length > 0 || fitFailure ? (
            <div ref={said} className={styles.states} data-reader-states>
              {!besidePanel && <StandingCard noun="map" id={mapId} owner={owner} ownerDeactivated={ownerDeactivated} />}
              {hidden.length > 0 && (
                <StateChip icon={<LockIcon />} data-reader-layers-hidden>
                  {hiddenWords(hidden.map((l) => l.name))}{ask && ` ${ask}`}
                </StateChip>
              )}
              {failed.map((l) => {
                const r = renders[l.id];
                const copy = layerFailureCopy(r && !r.ok ? (r.error ?? null) : null, "reader");
                return (
                  <ErrorNote
                    key={l.id}
                    message={`${l.name}: ${copy.message}`}
                    data-reader-layer-failed={l.id}
                  />
                );
              })}
              {fitFailure && (
                <ErrorNote message={fitFailure} onDismiss={() => setFitFailure(null)} />
              )}
            </div>
          ) : null
        }
        controls={
          <ReaderButtons>
            <StageStack cameraRef={cameraRef} bearing={stage.bearing} pitch={stage.pitch}>
              <StageButton action="Fit to data" icon={<FitIcon />} onClick={stage.fitAll} />
              <TooltipButton shown={tooltips} onChange={showTooltips} />
            </StageStack>
          </ReaderButtons>
        }
      />
    </>
  );
}
