import type * as maplibregl from "maplibre-gl";
import type { PickingInfo } from "@deck.gl/core";
import type { MutableRefObject } from "react";
import { isPlace, placeOf, type ClickedPlace } from "./clicked-place";
import { takeWashOff } from "./hover-wash";
import { pickOwner } from "./pick-owner";
import { hintRows, popupCard, type FieldRow, type PopupCard } from "./popup-card";
import type { RenderedLayer } from "./MapCanvas";

/**
 * Pointer-interaction coordination for the canvas — the hover tooltip and
 * wash, the pinned pop-up, cluster zoom and the pick seam — extracted from
 * MapCanvas at the touch (the decomposition rule: the feature that
 * touches the monster file extracts the piece it works on). Behavior is
 * unchanged except the seam itself: a pick now carries the clicked
 * feature's stable identity (its `feature_id` and drawn `kind`
 * properties, when the layer's render projects them) beside the owning
 * layer id, which is what the draw select tool reads. Established order
 * holds: Select-mode consumption first, then cluster zoom, then the
 * pop-up.
 */

export interface HoverInfo {
  x: number;
  y: number;
  entries: FieldRow[];
}

/** A click-pinned pop-up: anchored to a map coordinate so it
 * rides along as the view moves, with the place it describes and what it
 * says about it. */
export interface PinnedPopup {
  lng: number;
  lat: number;
  x: number;
  y: number;
  place: ClickedPlace;
  card: PopupCard;
}

/** The clicked feature's stable identity, when its layer projects one:
 * sketch rows carry feature_id and kind as real columns, and a builder
 * render keeps both whatever the layer's interaction lists, so a drawn
 * shape stays selectable with nothing to show on hover or click. */
export interface PickedFeature {
  featureId: string | null;
  kind: string | null;
}

/** What a pick handler made of a click: false leaves it to the canvas,
 * true takes it, and "selected" takes it as a shape selected on the map,
 * which also closes a pinned pop-up: that card is about another feature. */
export type FeaturePickResult = boolean | "selected";

export type FeaturePickHandler = (
  layerId: string,
  feature: PickedFeature,
) => FeaturePickResult;

/** Keep a pop-up anchor on screen so its card stays reachable on small
 * viewports. */
export function clampToView(
  instance: maplibregl.Map,
  x: number,
  y: number,
): [number, number] {
  const el = instance.getContainer();
  return [
    Math.min(Math.max(x, 90), Math.max(el.clientWidth - 90, 90)),
    Math.min(Math.max(y, 16), Math.max(el.clientHeight - 16, 16)),
  ];
}

export interface PointerContext {
  instance: maplibregl.Map;
  interactive: boolean;
  isDragging: () => boolean;
  pinnedRef: MutableRefObject<PinnedPopup | null>;
  layersRef: MutableRefObject<RenderedLayer[]>;
  markScaleRef: MutableRefObject<number>;
  onFeaturePickRef: MutableRefObject<FeaturePickHandler | undefined>;
  setHover: (hover: HoverInfo | null) => void;
  setPinned: (pinned: PinnedPopup | null) => void;
  /** What a click chooses, where that is another than what it tells about: the
   * shape around the click, though it is drawn as an outline alone, and none
   * where the click is only near the line of one. */
  chosenAt?: (info: PickingInfo) => PickingInfo | null;
}

/** Tiled layers pick from namespaced sub-layers (`<id>:mvt-…`), and deck
 * adds a `layerName` to what it reads from a tile: metadata, not data. */
const inTiles = (deckLayerId: string | undefined): boolean => !!deckLayerId?.includes(":mvt");

export function pointerHandlers(ctx: PointerContext): {
  onHover: (info: PickingInfo) => void;
  onClick: (info: PickingInfo) => void;
} {
  const {
    instance,
    interactive,
    isDragging,
    pinnedRef,
    layersRef,
    markScaleRef,
    onFeaturePickRef,
    setHover,
    setPinned,
    chosenAt = (info) => info,
  } = ctx;

  const onHover = (info: PickingInfo) => {
    const { object, x, y } = info;
    const layerId = info.layer?.id;
    // Before the pinned-popup early return — the pinned feature is
    // still clickable, so it keeps the pointer.
    instance.getCanvas().style.cursor =
      interactive && object && !isDragging() ? "pointer" : "";
    const owner = pickOwner(layersRef.current, layerId);
    const place = pinnedRef.current?.place;
    const onPlace = place !== undefined && isPlace(info, owner, place);
    if (onPlace) takeWashOff(info);
    // The pinned pop-up already says everything about its feature —
    // no tooltip shadowing it.
    if (!object || !interactive || !owner || onPlace) {
      setHover(null);
      return;
    }
    const { properties, clusterId } = object as { properties?: Record<string, unknown>; clusterId?: number | null };
    const entries = hintRows(owner, properties ?? {}, inTiles(layerId), clusterId != null);
    setHover(entries.length === 0 ? null : { x, y, entries });
  };

  const onClick = (info: PickingInfo) => {
    if (!interactive) return;
    // **Select mode eats the click first**: the armed picker takes the
    // feature's owning layer before cluster zoom and before popup
    // handling — a feature with no displayable fields still has an
    // owner, and discarding it after ownership was found was the seam
    // the plan named. The pick carries the feature's stable identity
    // too, for the draw select tool.
    {
      const pickCb = onFeaturePickRef.current;
      if (pickCb) {
        const chosen = chosenAt(info);
        const picked = chosen?.object && pickOwner(layersRef.current, chosen.layer?.id);
        if (picked) {
          const props = (chosen.object as { properties?: Record<string, unknown> }).properties ?? {};
          const featureId =
            typeof props.feature_id === "string" ? props.feature_id : null;
          const kind = typeof props.kind === "string" ? props.kind : null;
          const taken = pickCb(picked.id, { featureId, kind });
          if (taken) {
            setHover(null);
            if (taken === "selected") setPinned(null);
            return;
          }
        }
      }
    }
    const object = info.object as
      | { properties?: Record<string, unknown> }
      | undefined;
    // A click on empty map dismisses; on a feature, pins — clicking
    // another feature simply moves the card.
    if (!object) {
      setPinned(null);
      return;
    }
    // A cluster bubble zooms toward where it breaks apart; its
    // unclustered leaves pin pop-ups like any point.
    const bubble = object as {
      clusterId?: number | null;
      expansionZoom?: number | null;
      position?: [number, number];
    };
    if (bubble.clusterId != null && bubble.position) {
      setHover(null);
      setPinned(null);
      // The expansion zoom is LOGICAL (the cluster index's frame); the
      // camera speaks visual zoom, so the space's compensation goes
      // back on. Identity at markScale 1.
      instance.easeTo({
        center: bubble.position,
        zoom:
          (bubble.expansionZoom != null
            ? bubble.expansionZoom + Math.log2(markScaleRef.current)
            : instance.getZoom() + 2) + 0.2,
        duration: 480,
      });
      return;
    }
    const layerId = info.layer?.id;
    const owner = pickOwner(layersRef.current, layerId);
    const card = owner && popupCard(owner, object.properties ?? {}, inTiles(layerId));
    const coord = info.coordinate as [number, number] | undefined;
    if (!owner || !card || !coord) {
      setPinned(null);
      return;
    }
    setHover(null);
    takeWashOff(info);
    const [x, y] = clampToView(instance, info.x, info.y);
    setPinned({ lng: coord[0], lat: coord[1], x, y, place: placeOf(info, owner), card });
  };

  return { onHover, onClick };
}
