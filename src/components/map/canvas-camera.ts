import * as maplibregl from "@/lib/maplibre";
import { MAP_MAX_PITCH, MAP_MAX_ZOOM, MAP_MIN_PITCH, MAP_MIN_ZOOM } from "@/lib/map-runtime-limits";
import { coverCanvas, floorFor } from "@/lib/world-cover";
import type { CameraViewport } from "./camera-handle";

export const CANVAS_CAMERA_OPTIONS = {
  ...maplibregl.MAP_RENDERER_OPTIONS,
  minZoom: MAP_MIN_ZOOM,
  maxZoom: MAP_MAX_ZOOM,
  minPitch: MAP_MIN_PITCH,
  maxPitch: MAP_MAX_PITCH,
};

/** The camera slice shared by builder, reader, preview and server render.
 * Keep the world covering the canvas, including asymmetric view padding.
 * The attributes are a test observable, sampled from MapLibre after paint;
 * no host needs its own camera hook or a rounded status label to read it. */
export function attachCanvasCamera(
  instance: maplibregl.Map,
  host: HTMLElement,
  initialViewport: Pick<CameraViewport, "lng" | "lat" | "zoom">,
): () => void {
  const clampZoomToCanvas = () => {
    const h = host.clientHeight;
    if (h > 0) instance.setMinZoom(floorFor(h));
  };
  clampZoomToCanvas();
  instance.on("resize", clampZoomToCanvas);

  // MapLibre asks for the constraint while it works out a change, before
  // it commits it: a resize is constrained before the resize event lets the
  // floor rise. So the floor comes from the canvas, which is resized first,
  // and not from getMinZoom(), unless the canvas has no height to go by.
  const constrain = (lngLat: maplibregl.LngLat, zoom: number) => {
    const height = instance.getCanvas().clientHeight;
    const padding = instance.getPadding();
    const held = coverCanvas({ lat: lngLat.lat, zoom }, height, {
      floor: height > 0 ? floorFor(height) : instance.getMinZoom(),
      offset: ((padding.top ?? 0) - (padding.bottom ?? 0)) / 2,
    });
    return { center: new maplibregl.LngLat(lngLat.lng, held.lat), zoom: held.zoom };
  };
  instance.setTransformConstrain(constrain);


  // MapLibre's constructor already constrained the center without padding.
  // Reapply the request under our coverage rule: the earlier south clamp
  // can be inside the padded range, so installing the override cannot undo it.
  // This runs before paint and before MapCanvas subscribes to camera saves.
  instance.jumpTo({ center: [initialViewport.lng, initialViewport.lat], zoom: initialViewport.zoom });

  const readPaintedCamera = () => {
    const center = instance.getCenter();
    const camera = JSON.stringify({
      lng: center.lng,
      lat: center.lat,
      zoom: instance.getZoom(),
      pitch: instance.getPitch(),
      bearing: instance.getBearing(),
      height: instance.getCanvas().clientHeight,
      padding: instance.getPadding(),
    });
    if (host.dataset.mapCamera !== camera) host.dataset.mapCamera = camera;
    if (host.dataset.cameraPainted !== "true") host.dataset.cameraPainted = "true";
  };
  instance.on("render", readPaintedCamera);
  return () => {
    instance.off("resize", clampZoomToCanvas);
    instance.off("render", readPaintedCamera);
    delete host.dataset.mapCamera;
    delete host.dataset.cameraPainted;
  };
}
