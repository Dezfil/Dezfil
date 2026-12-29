"use client";

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { usePathname } from "next/navigation";
import type { MapWithLayers } from "@/lib/metadata/maps";
import type { Bounds } from "@/lib/geo-bounds";
import type { AttributionLine, BasemapStyle } from "@/lib/basemap";
import { useTheme } from "@/components/theme";
import { readApiError } from "../api";
import { serverUnreachable } from "../failure-copy";
import { readAgain } from "../read-again";
import { contributePath, releasePath } from "../shell/path-model";
import { acceptedDocumentFacts } from "../accepted-document-facts";
import { PlainCrumbTail } from "../shell/PlainCrumbTail";
import { StageButton, StageStack } from "../map/StageStack";
import type { CameraHandle } from "../map/camera-handle";
import { ErrorNote } from "../ui/ErrorNote";
import { StateChip } from "../ui/StateCard";
import { FitIcon, LockIcon } from "../ui/icons";
import { useOpensFramed } from "../map-opening";
import { BuilderLoadFailure, BuilderLoading } from "../builder/BuilderFallback";
import { builderBasemap } from "../builder/builder-basemap";
import { layerFailureCopy, layerUnavailable } from "../builder/layer-failure";
import { MapPresentation } from "../builder/MapPresentation";
import { beingMade, fetchLayerRender, renderBounds, type LayerRenderData } from "../builder/render-data";
import { useStageEdges } from "../builder/use-stage-edge";
import { mapWidgetEndpoints, useMapPresentation } from "../builder/use-map-presentation";
import { useTimeline } from "../builder/use-timeline";
import { useReaderWindow } from "./use-reader-window";
import type { PersonLabel } from "../sharing/people";
import { useSignedInSqlName } from "../sharing/signed-in";
import { askOwner } from "../document-states/ask-owner";
import { StandingCard } from "../document-states/StandingCard";
import { leadRoom } from "./lead-room";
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

export interface ReaderData {
  map: MapWithLayers;
  /** The project the map is filed in, when the reader reaches it. */
  projectId: string | null;
  renders: Record<string, LayerRenderData>;
}

/** The map and every layer's render, reads only. A layer's failed render
 * is that layer's state, never the page's. */
export async function loadReader(
  mapId: string,
  fetcher: typeof fetch = fetch,
): Promise<ReaderData> {
  let response: Response;
  try {
    response = await readAgain(`/api/maps/${mapId}`, {}, fetcher);
  } catch {
    throw new Error(serverUnreachable("load the map"));
  }
  if (!response.ok) throw new Error(await readApiError(response));
  const map = (await response.json()) as MapWithLayers & { projectId?: string | null };
  const entries = await Promise.all(
    map.layers.map(async (l) => [l.id, await fetchLayerRender(l.id, fetcher)] as const),
  );
  return { map, projectId: map.projectId ?? null, renders: Object.fromEntries(entries) };
}

interface BasemapProps {
  basemapUrl: string | null;
  basemapOverrideUrl: string | null;
  basemapOverrideAttribution: AttributionLine[];
  basemaps: BasemapStyle[];
}

type ReaderState =
  | { status: "pending" }
  | { status: "failed"; message: string }
  | { status: "ready"; data: ReaderData };

export function MapReader({ mapId, ...basemap }: BasemapProps & { mapId: string }) {
  const [state, setState] = useState<ReaderState>({ status: "pending" });
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let cancelled = false;
    loadReader(mapId).then(
      (data) => {
        if (!cancelled) setState({ status: "ready", data });
      },
      (e: unknown) => {
        if (!cancelled) {
          setState({ status: "failed", message: e instanceof Error ? e.message : "Failed to load map" });
        }
      },
    );
    return () => {
      cancelled = true;
    };
  }, [mapId, attempt]);

  if (state.status === "failed") {
    return (
      <BuilderLoadFailure
        message={state.message}
        onRetry={() => {
          setState({ status: "pending" });
          setAttempt((n) => n + 1);
        }}
      />
    );
  }
  if (state.status === "pending") return <BuilderLoading />;
  return (
    <ReaderStage
      mapId={mapId}
      map={state.data.map}
      projectId={state.data.projectId}
      renders={state.data.renders}
      {...basemap}
    />
  );
}

/** Which layers stay blank for this reader. */
export function hiddenWords(names: readonly string[]): string {
  return names.length === 1 ? `${names[0]} is not available to you.`
    : names.length === 2 ? `${names[0]} and ${names[1]} are not available to you.` : `${names.length} layers are not available to you.`;
}

/** Writes the reader never makes: the timeline's window, speed and dock
 * stay stored as the author left them. */
const keepStored = async () => false;
const keepLayer = async () => null;

export function ReaderStage({
  mapId,
  map: stored,
  projectId,
  renders: loaded,
  basemapUrl,
  basemapOverrideUrl,
  basemapOverrideAttribution,
  basemaps,
  besidePanel = false,
}: BasemapProps & {
  mapId: string;
  map: MapWithLayers;
  projectId: string | null;
  renders: Record<string, LayerRenderData>;
  /** The stage stands beside a panel where the builder's inspector would
   * (a template's How it's made): it keeps the builder's edge, and the
   * page around it names it in the header and the path. */
  besidePanel?: boolean;
}) {
  const { theme } = useTheme();
  const [renders, setRenders] = useState(loaded);
  const rendersRef = useRef(loaded);
  // The map under the window the reader leaves its timeline at: the canvas,
  // the strip and a fit take the window from its layer, as in the builder,
  // where the map is saved with it.
  const { map, asked, leaveAt } = useReaderWindow(stored);
  const mapRef = useRef<MapWithLayers | null>(map);
  useEffect(() => {
    mapRef.current = map;
  }, [map]);
  const cameraRef = useRef<CameraHandle | null>(null);
  // The first view is the saved one, or framed to the data while the map
  // has none of its own, as the builder's first load (map-opening.tsx).
  const framedOpening = useOpensFramed();
  const [fitBounds, setFitBounds] = useState<Bounds | null>(() => {
    const b = framedOpening ? renderBounds(Object.values(loaded)) : null;
    return b ? ([...b] as Bounds) : null;
  });
  // Layers whose tiles are still being made do not say where they lie: the map
  // is framed once none is, unless the reader has moved it by then.
  const awaitsFrame = useRef(framedOpening && fitBounds === null);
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

  const refreshLayer = useCallback(async (layerId: string) => {
    const data = await fetchLayerRender(layerId);
    rendersRef.current = { ...rendersRef.current, [layerId]: data };
    setRenders((r) => ({ ...r, [layerId]: data }));
    const all = Object.values(rendersRef.current);
    if (!awaitsFrame.current || all.some(beingMade)) return;
    awaitsFrame.current = false;
    const b = renderBounds(all);
    if (b && !cameraRef.current?.moved()) setFitBounds([...b]);
  }, []);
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
        lead={
          !besidePanel || broken.length > 0 || fitFailure ? (
            <div className={styles.states} ref={leadRoom} data-reader-states>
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
          <div className={styles.stack} data-reader-stack="top-right">
            <StageStack cameraRef={cameraRef} bearing={stage.bearing} pitch={stage.pitch}>
              <StageButton action="Fit to data" icon={<FitIcon />} onClick={stage.fitAll} />
            </StageStack>
          </div>
        }
      />
    </>
  );
}
