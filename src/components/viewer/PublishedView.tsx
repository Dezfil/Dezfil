"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import dynamic from "next/dynamic";
import type { Viewport } from "@/lib/metadata/maps";
import type { MapPreview } from "@/lib/publish/map-preview";
import type { PublishedView as PublicView } from "@/lib/publish/publish-service";
import type { LayerRenderData } from "@/lib/layer-service";
import type { RenderedLayer } from "../map/MapCanvas";
import { HintLayer } from "../ui/HintLayer";
import { StateNews } from "../ui/StateCard";
import {
  legendName,
  orderForLegend,
  successfulLegendLayers,
} from "@/lib/style/legend-order";
import { LIVE_FILTER_SLOTS, type LiveDim } from "@/lib/live-filters";
import { SettleStatus } from "../widgets/SettleStatus";
import widgetStyles from "../widgets/Widgets.module.css";
import { readAgain } from "../read-again";
import {
  useWidgetDashboard,
  type DashboardLayer,
} from "../widgets/use-widget-dashboard";
import type { NamedStyle } from "../map/LegendPanel";
import type { Bounds } from "@/lib/geo-bounds";
import type { FitPadding } from "@/lib/fit-camera";
import {
  effectiveExtent,
  mergeExtent,
  type ExtentLayer,
} from "@/lib/map-extent";
import { fetchPublishedExtent } from "./published-extent";
import { useAskAgain } from "./use-ask-again";
import { useTryAgain } from "./use-try-again";
import { publishedEndpoints } from "./published-endpoints";
import { movedWindow, msToTimeValue } from "./published-window";
import {
  BASEMAP_FALLBACKS,
  basemapCreditIn,
  basemapKindIn,
  offeredOnly,
  type BasemapKey,
  type BasemapStyle,
} from "@/lib/basemap";
import { labelBasemapTone } from "@/lib/basemap-effective";
import { useSyncViewTheme, useViewTheme } from "./use-view-theme";
import { BasemapCredit } from "../map/BasemapCredit";
import { BasemapPicker } from "../map/BasemapPicker";
import { StageButton, StageStack } from "../map/StageStack";
import { FitIcon, MoonIcon, SunIcon } from "../ui/icons";
import type { CameraHandle } from "../map/camera-handle";
import { timeToMs, windowToRange, type TimeWindowMs } from "@/lib/time";
import { createStatusChannel } from "@/lib/map-status";
import { CursorReadout } from "./CursorReadout";
import { PublishedNotFound } from "./PublishedNotFound";
import { FailedLayers } from "./FailedLayers";
import { chartWords, selectionWords } from "./failure-words";
import { layerTrouble } from "./layer-trouble";
import { focusMap } from "./focus-map";
import { DesktopLayout } from "./DesktopLayout";
import { ViewerTimeline } from "./ViewerTimeline";
import { SmallLayout } from "./small/SmallLayout";
import { useSmallFraming } from "./small/small-framing";
import { useSmallScreen } from "./small-screen";
import type { ViewAddresses } from "./view-addresses";
import type { ViewerParts } from "./viewer-parts";
import { WithoutMap } from "./WithoutMap";
import styles from "./PublishedView.module.css";

const MapCanvas = dynamic(
  () => import("../map/MapCanvas").then((m) => m.MapCanvas),
  { ssr: false },
);

type Status = "loading" | "ok" | "notfound" | "error";
/** The page's own answer, or a preview of it, which also names the layers that
 * the person who looks cannot see. */
export type ViewData = PublicView & Partial<Pick<MapPreview, "unavailableLayers">>;

/** The reader's layers in the shared extent contract: what is
 * drawn, and under which constraints. Used by BOTH the initial framing and
 * the Fit control — a map that opened on the unfiltered extent and only
 * corrected itself when the reader pressed Fit would still open framing
 * rows it is not drawing. */
function readerExtentLayers(
  layers: ViewData["layers"],
  dims: Record<string, LiveDim[]>,
  staged: Record<string, LayerRenderData | undefined>,
  live: Record<string, [number, number][]>,
): ExtentLayer[] {
  return layers.map((l) => {
    const settle = staged[l.id];
    const drawn = settle?.ok && settle.geojson ? settle : l.render;
    const layerDims = dims[l.id] ?? [];
    const ranges = live[l.id];
    return {
      id: l.id,
      // The payload carries only the layers the author left visible.
      visible: true,
      geojson: drawn.ok ? (drawn.geojson ?? null) : null,
      tiles:
        drawn.ok && drawn.geojson
          ? null
          : l.render.ok
            ? (l.render.tiles?.bounds ?? null)
            : null,
      dims: ranges
        ? layerDims.map((d, i) => (ranges[i] ? { ...d, range: ranges[i] } : d))
        : layerDims,
    };
  });
}

const opensFramed = (framing: boolean | ((opening: Viewport) => boolean), opening: Viewport) =>
  typeof framing === "function" ? framing(opening) : framing;

export function PublishedView({
  addresses,
  basemapUrl,
  basemaps,
  embedded = false,
  framed: framing = false,
  operatorPage = null,
  card,
  gone = <PublishedNotFound />,
}: {
  /** Where the page asks for the map and for what a reader does with it. */
  addresses: ViewAddresses;
  basemapUrl: string | null;
  /** The styles this instance offers, server-injected. Imagery is
   * configured rather than shipped, so it is a picker card only where it
   * is configured. */
  basemaps: BasemapStyle[];
  /** The generated embed's marked view: zoom, north and fit
   * only. An embed is usually small and sits inside someone else's page,
   * where a theme or basemap switch belongs to the host, not to us. */
  embedded?: boolean;
  /** Whether the map opens framed to its data. The page decides it as it is
   * served, by the builder's own rule (map-opening.ts): only a map with no
   * view of its own does, every other opens at its author's view. A preview
   * learns the view with the map, and hands in the rule. */
  framed?: boolean | ((opening: Viewport) => boolean);
  /** The page of whoever runs this instance, linked beside the credit;
   * null where the instance names none. */
  operatorPage?: string | null;
  /** What a preview says beside the map's name, and before there is a map. */
  card?: (view: ViewData | null) => ReactNode;
  /** What stands where there is no such map. */
  gone?: ReactNode;
}) {
  const [status, setStatus] = useState<Status>("loading");
  const [view, setView] = useState<ViewData | null>(null);
  const [fitBounds, setFitBounds] = useState<Bounds | null>(null);
  // Live view status for the cursor readout — the builder's channel
  // pattern, so cursor motion re-renders only the readout.
  const [statusChannel] = useState(createStatusChannel);
  // Reader theme: a load-local switch over the authored default the route
  // stamped before paint — nothing is remembered, so every fresh load
  // opens the way the author currently publishes. The sync keeps the
  // wrapper's chrome scope on the effective theme, whether the reader
  // switched or a payload refresh carried an authored update.
  const { effective: effectiveViewTheme, toggle: toggleViewTheme, rootRef: viewerRootRef } = useViewTheme();
  // The reader's basemap, also load-local. `undefined` means untouched —
  // distinct from an explicit Auto, which is a choice the reader made.
  const [readerBasemap, setReaderBasemap] = useState<
    BasemapKey | null | undefined
  >(undefined);
  useSyncViewTheme(
    viewerRootRef,
    view ? effectiveViewTheme(view.theme ?? "dark") : null,
  );

  // Bumped to refetch while tiles are preparing.
  const [pollTick, setPollTick] = useState(0);
  // A refetch that fails leaves the view and the status as they were, so
  // the reads that ended are counted: the poll waits on every one of them,
  // failed or not.
  const [reads, setReads] = useState(0);
  const framed = useRef(false);

  // The docked timeline, viewer side: everything a viewer does — scrub,
  // play, speed — is local state over the payload's block; nothing
  // persists. Seeded once per map so a tile poll can't reset a scrub.
  const [timeState, setTimeState] = useState<{
    window: TimeWindowMs;
    speed: number;
  } | null>(null);
  const timeSeeded = useRef(false);
  // Reader camera: the published camera restores the author's pitch, and
  // the stage stack drives zoom, north and tilt from the same handle the
  // builder uses.
  const cameraRef = useRef<CameraHandle | null>(null);
  const [pitch, setPitch] = useState(0);
  const [bearing, setBearing] = useState(0);
  // Fitting's own transient failure: a camera move that could not be
  // computed is not a layer or page failure, and it must not be silent
  // either.
  const [fitFailure, setFitFailure] = useState<string | null>(null);
  const fitSeqRef = useRef(0);
  // A phone's page, or any frame as small, has a layout of its own. It says
  // here what its parts cover of the map; the desktop's covers nothing a fit
  // has to be told of.
  const small = useSmallScreen();
  const coveredRef = useRef<FitPadding | null>(null);
  const onCovered = useCallback((covered: FitPadding | null) => {
    coveredRef.current = covered;
  }, []);
  const saved = useMemo(
    () => (view && !opensFramed(framing, view.viewport) ? { ...view.viewport, pitch: view.viewport.pitch ?? 0, bearing: view.viewport.bearing ?? 0 } : null),
    [view, framing],
  );
  const frameSmall = useSmallFraming({ shape: small, saved, fitBounds, covered: coveredRef, page: viewerRootRef, camera: cameraRef, refit: setFitBounds });
  const setRangeRef = useRef<
    ((layerId: string, field: string, range: [number, number]) => void) | null
  >(null);
  const onLiveRangeSetter = useCallback(
    (set: (layerId: string, field: string, range: [number, number]) => void) => {
      setRangeRef.current = set;
    },
    [],
  );

  useEffect(() => {
    let cancelled = false;
    const failedRead = () => {
      setStatus((s) => (s === "ok" ? s : "error"));
      setReads((n) => n + 1);
    };
    (async () => {
      try {
        const response = await readAgain(addresses.view);
        if (response.status === 404) {
          if (!cancelled) setStatus("notfound");
          return;
        }
        if (!response.ok) {
          // A refetch that fails must not replace a usable page with the
          // page-level splash: one layer's failure never takes the view
          // down. Once the page reads ok it stays ok — only a load with
          // nothing on screen errors.
          if (!cancelled) failedRead();
          return;
        }
        const data = (await response.json()) as ViewData;
        if (cancelled) return;
        setView(data);
        setReads((n) => n + 1);
        setStatus("ok");
        if (!timeSeeded.current && data.timeline) {
          timeSeeded.current = true;
          setTimeState({
            window: [
              data.timeline.window.min === null
                ? null
                : timeToMs(data.timeline.window.min),
              data.timeline.window.max === null
                ? null
                : timeToMs(data.timeline.window.max),
            ],
            speed: data.timeline.speed,
          });
        }
        // Frame the data once, on a map with no view of its own — a poll
        // refresh must not move the camera. The frame is the EFFECTIVE
        // extent: a published map with a live filter or an initial timeline
        // window would otherwise open framing rows it is not drawing, and
        // only correct itself if the reader happened to press Fit.
        if (opensFramed(framing, data.viewport) && !framed.current) {
          const dims: Record<string, LiveDim[]> = {};
          for (const l of data.layers) {
            if (l.liveFilters?.length) dims[l.id] = l.liveFilters;
          }
          if (data.timeline) {
            const t = data.timeline;
            const scrubbed: LiveDim = {
              field: t.field,
              kind: "timerange",
              range: windowToRange([
                t.window.min === null ? null : timeToMs(t.window.min),
                t.window.max === null ? null : timeToMs(t.window.max),
              ]),
            };
            const existing = dims[t.layerId] ?? [];
            const at = existing.findIndex(
              (d) => d.kind === "timerange" && d.field === t.field,
            );
            dims[t.layerId] =
              at === -1
                ? [...existing, scrubbed]
                : existing.map((d, i) => (i === at ? scrubbed : d));
          }
          const local = effectiveExtent(
            readerExtentLayers(data.layers, dims, {}, {}),
          );
          // A tiled layer under a constraint cannot be framed locally; the
          // initial frame uses what the browser can answer rather than
          // waiting on the network before the map appears.
          if (local.bounds) {
            framed.current = true;
            setFitBounds(local.bounds);
          }
        }
      } catch {
        if (!cancelled) failedRead();
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [addresses.view, pollTick, framing]);

  // Tiles still preparing when the page loaded: poll (within the published
  // freshness bound) until they settle, then draw.
  const preparing = useMemo(
    () =>
      (view?.layers ?? []).filter(
        (l) => l.render.ok && l.render.tiles?.state === "building",
      ),
    [view],
  );
  useEffect(() => {
    if (status !== "ok" || preparing.length === 0) return;
    const timer = setTimeout(() => setPollTick((t) => t + 1), 5000);
    return () => clearTimeout(timer);
  }, [status, preparing, reads]);

  // Failed layers are a visible state, never silent absence — every
  // envelope class, inline and tiled alike. A preview says in its card
  // which ones the person who looks cannot see, and the page's own tries
  // for a busy server come before a layer is called missing.
  const readAnew = useCallback(() => setPollTick((t) => t + 1), []);
  const askingAgain = useAskAgain(view, reads, readAnew);
  const { trying, answered, tryAgain } = useTryAgain(reads, readAnew);
  const trouble = useMemo(() => view && layerTrouble(view, askingAgain), [view, askingAgain]);
  const toMap = useCallback(() => focusMap(viewerRootRef.current), [viewerRootRef]);

  const renderedLayers: RenderedLayer[] = useMemo(
    () =>
      (view?.layers ?? []).map((l) => ({
        id: l.id,
        name: legendName(l),
        style: l.style, // already effective — the server resolved the viz fill
        visible: l.visible,
        tooltip: l.tooltip,
        popup: l.popup,
        viz: l.viz,
        geojson: l.render.ok ? l.render.geojson : null,
        tiles:
          l.render.ok &&
          l.render.tiles?.state === "ready" &&
          l.render.tiles.url
            ? {
                url: l.render.tiles.url,
                minZoom: l.render.tiles.minZoom,
                maxZoom: l.render.tiles.maxZoom,
              }
            : null,
      })),
    [view],
  );

  // The viewer's live filtering: each layer's payload carries its
  // resolved dimensions; the docked timeline's dimension follows the
  // viewer's scrub instead of the published settled window. Older cached
  // payloads without the field degrade to just the timeline.
  const canvasFilters: Record<string, LiveDim[]> = useMemo(() => {
    const out: Record<string, LiveDim[]> = {};
    for (const l of view?.layers ?? []) {
      if (l.liveFilters?.length) out[l.id] = l.liveFilters;
    }
    if (view?.timeline && timeState) {
      const t = view.timeline;
      const scrubbed: LiveDim = {
        field: t.field,
        kind: "timerange",
        range: windowToRange(timeState.window),
      };
      const dims = (out[t.layerId] ?? []).slice();
      const idx = dims.findIndex(
        (d) => d.kind === "timerange" && d.field === t.field,
      );
      if (idx === -1) dims.push(scrubbed);
      else dims[idx] = scrubbed;
      out[t.layerId] = dims;
    }
    return out;
  }, [view, timeState]);

  const legendLayers: NamedStyle[] = useMemo(
    () =>
      // A failed layer draws nothing — the legend must not advertise it
      // as drawn. Order is the shared legend decision: the panel's way,
      // or the stored arrangement.
      orderForLegend(
        successfulLegendLayers(view?.layers ?? [], (l) => l.render.ok),
        view?.legendOrder,
      ).map((l) => ({
          name: l.name,
          style: l.style,
          visible: l.visible,
          inLegend: l.inLegend,
          viz: l.viz,
          geometryType: l.render.ok ? (l.render.geometryType ?? null) : null,
          legendTitle: l.legendTitle,
          legendLabels: l.legendLabels,
          legendAttrs: l.legendAttrs,
        })),
    [view],
  );

  // The live dashboard: the same hook and cards as the builder, against the
  // page's own endpoints. Selections are the reader's session state — the page
  // opens unselected and nothing persists.
  const widgets = useMemo(() => view?.widgets ?? [], [view]);
  const legendCorner = view?.legendCorner ?? "bottom-left";
  // The cards count under the window the reader left the timeline at. It
  // reaches here once the strip has come to rest, as the builder's does.
  const readerWindow = useMemo(() => movedWindow(view?.timeline, timeState?.window), [view, timeState]);
  const widgetEndpoints = useMemo(() => publishedEndpoints(addresses, readerWindow), [addresses, readerWindow]);
  const dashboardLayers: DashboardLayer[] = useMemo(
    () =>
      (view?.layers ?? []).map((l) => ({
        id: l.id,
        vizType: l.viz.type,
        liveFiltered: !!(l.render.ok && l.render.liveFiltered),
        // Count the dims actually enforced — the scrubbed timeline can
        // add one beyond the shipped list on older payloads (the budget
        // must see every occupied slot).
        storedDims: (canvasFilters[l.id] ?? l.liveFilters ?? []).length,
      })),
    [view, canvasFilters],
  );
  const dash = useWidgetDashboard({
    widgets,
    layers: dashboardLayers,
    endpoints: widgetEndpoints,
    revision: `${addresses.view} ${readerWindow?.min} ${readerWindow?.max}`,
  });
  // Shipped live filters, the scrubbed timeline, and widget selections
  // share the fixed GPU slots.
  const mergedCanvasFilters = useMemo(() => {
    const out: Record<string, LiveDim[]> = { ...canvasFilters };
    for (const [id, dims] of Object.entries(dash.selectionDims)) {
      out[id] = [...(out[id] ?? []), ...dims].slice(0, LIVE_FILTER_SLOTS);
    }
    return out;
  }, [canvasFilters, dash.selectionDims]);
  // Computed layers draw their settle re-render while selections constrain
  // them; the shipped render returns when selections clear.
  const stagedLayers = useMemo(
    () =>
      renderedLayers.map((rl) => {
        const settle = dash.settleRenders[rl.id];
        return settle?.ok && settle.geojson
          ? { ...rl, geojson: settle.geojson, tiles: null }
          : rl;
      }),
    [renderedLayers, dash.settleRenders],
  );

  if (status !== "ok" || !view) {
    return <WithoutMap status={status === "ok" ? "error" : status} gone={gone} card={card?.(null)} />;
  }

  const timeline = view.timeline;

  // The effective theme: the reader's load-local switch, else the
  // authored default. The canvas fallback follows too.
  const authoredTheme = view.theme ?? "dark";
  const effTheme = effectiveViewTheme(authoredTheme);

  // The effective basemap. The reader's pick wins over the authored key;
  // `undefined` means they never touched it.
  const authoredKey = view.basemapKey ?? null;
  // The pick applies exactly as made. The Dark/Light pairing is a move
  // the THEME control makes — see onToggleTheme below — not a rule
  // applied to the current key on every render: deriving it here would
  // make picking Light in dark mode snap straight back to Dark, so one
  // of the two cards could never be chosen at all.
  const themedKey: BasemapKey | null =
    readerBasemap === undefined ? authoredKey : readerBasemap;
  // The authored custom style is the effective basemap until the reader picks a built-in — fixed in
  // both themes, credited from its save-time snapshot. The switch is one-way for the load (decided
  // with eyes open): the custom style is not a picker card, so there is no way back until reload.
  const authoredCustom = view.customBasemap ?? null;
  const customActive = authoredCustom !== null && readerBasemap === undefined;
  // A listed style with no address draws the plain background; the
  // deployment default is for a style the instance does not draw.
  const styleUrl = (key: BasemapKey) => {
    const listed = basemaps.find((b) => b.key === key);
    return listed ? listed.url : basemapUrl;
  };
  const themedBasemapUrl = customActive
    ? authoredCustom.url
    : themedKey === null
      ? // Auto. A deployment override pins it in both themes; otherwise
        // it follows the effective theme — from the payload's pair when
        // the author was on Auto, and resolved here when they were not
        // (the payload carries no pair in that case).
        view.basemapPinned
        ? basemapUrl
        : (view.basemapForTheme?.[effTheme] ?? styleUrl(effTheme))
      : styleUrl(themedKey);
  // Kind and credit follow the *effective* style, not the authored one.
  // Kind matters beyond looks: the authored content-group toggles apply
  // to vector styles only, and applying a hidden "Land" to imagery would
  // blank the photo. The credit matters because the imagery terms require
  // it wherever the imagery is shown — including when a reader chose it.
  const readerMovedBasemap =
    !customActive && (readerBasemap !== undefined || themedKey !== authoredKey);
  const effBasemapKind = readerMovedBasemap
    ? basemapKindIn(basemaps, themedKey)
    : (view.basemapKind ?? "vector");
  const effAttribution = readerMovedBasemap
    ? basemapCreditIn(basemaps, themedKey)
    : (view.basemapAttribution ?? basemapCreditIn(basemaps, themedKey));
  // Labels follow the basemap the reader actually sees: their pick over
  // the saved one, on the reader's theme where its tone is not known.
  const labelTone = labelBasemapTone({
    key: themedKey,
    custom: customActive,
    theme: effTheme,
    basemaps,
    overridden: view.basemapPinned,
  });

  // Which optional controls this publication exposes. An older cached
  // payload carries none, and every control reads on — the same reading
  // a publication that never stated a set gets.
  const controls = view.viewerControls;
  const showTilt = controls?.tilt !== false;
  const showFit = controls?.fit !== false;
  // An embed keeps the earlier strip. A close sitting
  // accepted that minimal-chrome composition; enabling copy inside a
  // cross-origin iframe would also require a clipboard-write allowance.
  const showCoords = !embedded && controls?.coords !== false;
  // An embed never offers theme or basemap: it sits inside someone
  // else's page, where those choices are the host's.
  const showTheme = !embedded && controls?.theme !== false;
  const showBasemap = !embedded && controls?.basemap !== false;
  const stackTilt = !embedded && showTilt;

  // The theme control moves an unpinned Auto (which follows the theme by
  // definition) and moves the Dark/Light pair with it — those two styles
  // *are* the modes, so leaving them fixed while the chrome flipped read
  // as a bug. Streets and Satellite are choices about content, not mode,
  // and stay put. This supersedes fixed-explicit-basemap rule for those
  // two, on the published viewer only. The pair is taken where the
  // instance offers it, as the switcher lists only offered styles, or
  // where it is the publication's own style, which the map holds even
  // hidden; otherwise the chrome flips and the style stays. A map on its
  // own custom style still carries the key it was on before, but that
  // key is not a style the publication holds: its own style is the
  // custom one, so the stored key opens no way onto a hidden pair.
  const ownKey = authoredCustom === null ? authoredKey : null;
  const onToggleTheme = () => {
    const pair = effTheme === "dark" ? "light" : "dark";
    // A custom style pins both themes: the pairing below must not fire
    // while it is active, or a mere theme toggle would set
    // readerBasemap and silently replace the custom style for the rest
    // of the load.
    if (!customActive && (themedKey === "dark" || themedKey === "light") &&
        (pair === ownKey || offeredOnly(basemaps).some((b) => b.key === pair))) {
      setReaderBasemap(pair);
    }
    toggleViewTheme(authoredTheme);
  };

  // Fit measures what the reader is actually looking at: the timeline
  // window, their widget selections, and the layer filters the canvas
  // enforces. A tiled layer's answer comes from the server, because its
  // features never reach the browser whole; an answer the reader's state
  // has outrun is dropped rather than applied.
  const fitToData = () => {
    const seq = ++fitSeqRef.current;
    void (async () => {
      const live = cameraRef.current?.liveRanges() ?? {};
      const layers = readerExtentLayers(
        view.layers,
        mergedCanvasFilters,
        dash.settleRenders,
        live,
      );
      const local = effectiveExtent(layers);
      let bounds = local.bounds;
      for (const id of local.deferred) {
        const answer = await fetchPublishedExtent(addresses, id, {
          selections: dash.selections,
          timeline:
            view.timeline && view.timeline.layerId === id && timeState
              ? {
                  min: msToTimeValue(timeState.window[0]),
                  max: msToTimeValue(timeState.window[1]),
                }
              : undefined,
        });
        if (seq !== fitSeqRef.current) return;
        if (!answer.ok) {
          setFitFailure(answer.message);
          return;
        }
        bounds = mergeExtent(bounds, answer.box);
      }
      if (seq !== fitSeqRef.current) return;
      setFitFailure(null);
      // A fresh array every press: the canvas's fit effect keys on
      // reference identity, so handing back the same one would silently do
      // nothing the second time. Nothing drawn leaves the camera alone.
      if (bounds) setFitBounds([...bounds] as Bounds);
    })();
  };

  const parts: ViewerParts = {
    name: view.name,
    card: card?.(view),
    preparing: preparing.length > 0,
    troubles: (
      <>
        {fitFailure && (
          <span className={styles.layerFailed} role="alert" data-fit-failed>
            {fitFailure}
          </span>
        )}
        <FailedLayers trouble={trouble} trying={trying} onTry={tryAgain} onLeft={toMap} />
      </>
    ),
    // Zoom in, zoom out and north always stand.
    buttons: 3 + [stackTilt, showFit, showTheme, showBasemap].filter(Boolean).length,
    controls: (
      <StageStack
        cameraRef={cameraRef}
        bearing={bearing}
        pitch={pitch}
        tilt={stackTilt}
      >
        {showFit && (
          <StageButton
            action="Fit to data"
            icon={<FitIcon />}
            onClick={fitToData}
          />
        )}
        {showTheme && (
          <StageButton
            action={
              effTheme === "dark"
                ? "Switch to light theme"
                : "Switch to dark theme"
            }
            icon={effTheme === "dark" ? <MoonIcon /> : <SunIcon />}
            aria-pressed={effTheme === "dark"}
            onClick={onToggleTheme}
          />
        )}
        {showBasemap && (
          <BasemapPicker
            active={themedKey}
            custom={customActive}
            pinned={view.basemapPinned ?? false}
            basemaps={basemaps}
            onPick={setReaderBasemap}
          />
        )}
      </StageStack>
    ),
    rail:
      widgets.length > 0
        ? {
            widgets,
            values: dash.values,
            valuesState: dash.valuesState,
            words: chartWords,
            onRetryValues: dash.retryValues,
            selections: dash.selections,
            onToggleCategory: dash.toggleCategory,
            onBrush: dash.brushRange,
            onClear: dash.clearSelection,
          }
        : null,
    notices: (
      <>
        {dash.hint && <div className={widgetStyles.hint}>{dash.hint}</div>}
        <SettleStatus
          states={dash.settleStates}
          layerNames={Object.fromEntries(
            view.layers.map((l) => [l.id, legendName(l)]),
          )}
          words={selectionWords}
          onRetry={dash.retrySettle}
          layersLoading={askingAgain}
        />
      </>
    ),
    // The docked timeline: scrub, play, and speed work for the viewer;
    // everything stays client-side — read-only page.
    timeline: timeline && timeState && (
      <ViewerTimeline
        timeline={timeline}
        window={timeState.window}
        speed={timeState.speed}
        onWindow={(win) => setRangeRef.current?.(timeline.layerId, timeline.field, windowToRange(win))}
        onSettle={(win) => setTimeState((s) => (s ? { ...s, window: win } : s))}
        onSpeed={(speed) => setTimeState((s) => (s ? { ...s, speed } : s))}
      />
    ),
    legendLayers,
    legendCorner,
    credit: (
      <footer className={styles.attribution}>
        {/* The cursor readout shares the strip: the same ambient-truth
            register as the credit. Off unless the author left "Cursor
            coordinates" on; absent on coarse pointers. */}
        {showCoords && <CursorReadout channel={statusChannel} />}
        {/* Credit follows the effective basemap (the reader's own
            pick) — the imagery terms require their credit wherever
            the imagery is shown. A stale cached payload without the
            field keeps the historical lines. */}
        <BasemapCredit lines={effAttribution} />
        <span className={styles.made}>made with Dezfil</span>
        {operatorPage && (
          <a href={operatorPage} target="_blank" rel="noreferrer" className={styles.operator}>
            Contact and privacy
          </a>
        )}
      </footer>
    ),
  };

  return (
    <div className={styles.viewer} ref={viewerRootRef} data-viewer-small={small ?? undefined}>
      {/* The shared tooltip, scoped to the reader's theme (the Menu
          precedent — a body portal would strand it unthemed). */}
      <HintLayer scope={viewerRootRef} />
      {/* Said again when the reader's own try ends in the same words. */}
      <StateNews
        of={trouble && `${answered} ${trouble.aloud}`}
        words={trouble?.aloud ?? ""}
        urgent={trouble?.again}
      />
      <div className={styles.canvas}>
        <MapCanvas
          basemapUrl={themedBasemapUrl}
          basemapLayers={view.basemapLayers}
          basemapKind={effBasemapKind}
          customBasemap={customActive}
          fallbackColor={BASEMAP_FALLBACKS[effTheme]}
          layers={stagedLayers}
          initialViewport={view.viewport}
          fitBounds={fitBounds}
          liveFilters={mergedCanvasFilters}
          onLiveRangeSetter={onLiveRangeSetter}
          timelineOpen={!!(timeline && timeState)}
          covered={coveredRef}
          onZoomHandle={(handle) => {
            cameraRef.current = handle;
            if (handle) frameSmall(handle);
          }}
          onBearingChange={setBearing}
          onPitchChange={setPitch}
          onStatus={statusChannel.emit}
          // Labels match the published chrome's face, embeds included.
          labels={{ face: "archivo", tone: labelTone, theme: effTheme }}
        />
      </div>

      {small ? (
        <SmallLayout {...parts} shape={small} onCovered={onCovered} />
      ) : (
        <DesktopLayout {...parts} />
      )}
    </div>
  );
}
