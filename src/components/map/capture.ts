import type * as maplibregl from "maplibre-gl";
import type { MapLibreOverlay } from "@deck.gl/maplibre";
import { renderTilesSettled } from "@/lib/export/render-settle";

/**
 * Canvas capture for the map surface — extracted from MapCanvas (the
 * decomposition habit's at-touch slice). One consumer: the export card's
 * full-resolution capture, where every failure is a thrown CaptureError
 * the card must surface. The map's pixel ratio and the deck overlay's
 * device-pixel setting are raised so both WebGL backing buffers render
 * at the target size, the map settles idle, the composite is read
 * inside a render event (the basemap's buffer is only readable there —
 * no preserved buffer, that would perturb rendering everywhere else),
 * and the settings are restored on every outcome. Backing sizes are
 * validated first: a renderer that clamped or resized on a different
 * frame must fail loudly, never download a nominally correct image
 * (raised at review). Map card pictures are made on the server, never
 * from a person's canvas.
 */

export class CaptureError extends Error {
  constructor(
    /** Which validation refused: sizing, readback, or settle timeout. */
    public readonly reason: "clamped" | "unreadable" | "timeout",
    message: string,
  ) {
    super(message);
    this.name = "CaptureError";
  }
}

/** How long a raised-resolution render may take to settle before the
 * capture fails visibly instead of leaving the card busy forever. */
const SETTLE_TIMEOUT_MS = 20_000;

/** Backing-buffer tolerance in device pixels: rounding, not clamping. */
const SIZE_TOLERANCE = 2;

/** Where the basemap lifecycle stamps the loaded style's URL. */
export const PAINTED_BASEMAP_KEY = "paintedBasemap";

export interface CaptureTarget {
  width: number;
  height: number;
}

/** A load probe over the caller's live deck layer instances: loaded when
 * every layer reports so (tile layers report per-sublayer). */
export function layersLoadedProbe(
  get: () => readonly unknown[],
): () => boolean {
  return () =>
    get().every((l) => (l as { isLoaded?: boolean }).isLoaded !== false);
}

/** How often the readiness probe re-evaluates while unready. */
const READINESS_POLL_MS = 200;

/** Hand the validated full-res export capture to its consumer at map
 * mount and, for the bare render route, a readiness signal: the map idle
 * with its committed deck layer set fully loaded. The commitment check is
 * generation-aware by construction — the initially empty deck state can
 * never read as ready when layers are expected, because the caller's
 * expected count gates it. After the render driver's settle signal, replace
 * the whole basemap-load condition (style JSON, sprite, glyphs and tiles):
 * within one poll (200 ms), request a paint of the available content and
 * wait for that paint instead. loaded() cannot remain beside painted,
 * because the same pending tile also holds loaded() false and would stall
 * readiness again. This covers any host or thread without reloading a source.
 * Lives here so MapCanvas carries one call,
 * not the wiring. Returns a disposer for the poll. */
export function wireCaptureHandles(opts: {
  instance: maplibregl.Map;
  overlay: MapLibreOverlay;
  fallbackColor: () => string;
  deckLayers: () => readonly unknown[];
  expectedLayerCount?: () => number;
  onCaptureHandle?: (capture: CaptureAtSize | null) => void;
  onReadiness?: (ready: boolean) => void;
}): () => void {
  opts.onCaptureHandle?.((target) =>
    captureAtSize(
      opts.instance,
      opts.overlay,
      target,
      opts.fallbackColor(),
      layersLoadedProbe(opts.deckLayers),
    ),
  );
  if (!opts.onReadiness) return () => {};
  const loaded = layersLoadedProbe(opts.deckLayers);
  return wireMapReadiness(
    opts.instance,
    () => opts.deckLayers().length >= (opts.expectedLayerCount?.() ?? 0) && loaded(),
    opts.onReadiness,
  );
}

/** The readiness signal by itself, for a map with or without data layers of
 * deck: `drawn` says whether what is laid over the basemap is all there. */
export function wireMapReadiness(
  instance: maplibregl.Map,
  drawn: () => boolean,
  onReadiness: (ready: boolean) => void,
): () => void {
  let last: boolean | null = null;
  let settling = false;
  let painted = false;
  const onSettledPaint = () => { painted = true; evaluate(); };
  const evaluate = () => {
    if (!settling && renderTilesSettled()) {
      settling = true;
      instance.once("render", onSettledPaint);
      instance.triggerRepaint();
    }
    const ready =
      (settling ? painted : instance.loaded() && instance.areTilesLoaded()) &&
      !instance.isMoving() &&
      drawn();
    if (ready !== last) {
      last = ready;
      onReadiness(ready);
    }
  };
  const timer = setInterval(evaluate, READINESS_POLL_MS);
  instance.on("idle", evaluate);
  evaluate();
  return () => {
    clearInterval(timer);
    instance.off("idle", evaluate);
    instance.off("render", onSettledPaint);
  };
}

export type CaptureAtSize = (
  target: CaptureTarget,
) => Promise<HTMLCanvasElement>;

/** Wait for the map AND the data overlay to settle after a device-pixel
 * change, bounded. MapLibre's idle says nothing about deck: deck loads tile layers asynchronously
 * AND applies a device-pixel change only on its own next redraw — observed directly (the overlay
 * canvas read back at preview size while maplibre's was already raised). So the wait observes the
 * actual conditions: layer load state through the caller's probe, and both backing buffers at their
 * expected size, nudging deck's redraw each pass. The read-time
 * validation stays as the final gate. */
async function settled(
  instance: maplibregl.Map,
  overlay: MapLibreOverlay,
  overlayLoaded: () => boolean,
  buffersAtSize: () => boolean,
): Promise<void> {
  const deadline = Date.now() + SETTLE_TIMEOUT_MS;
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      instance.off("idle", onIdle);
      reject(
        new CaptureError(
          "timeout",
          "The map did not settle at export resolution in time.",
        ),
      );
    }, SETTLE_TIMEOUT_MS);
    const onIdle = () => {
      clearTimeout(timer);
      resolve();
    };
    instance.once("idle", onIdle);
    instance.triggerRepaint();
  });
  while (!overlayLoaded() || !buffersAtSize()) {
    if (Date.now() > deadline) {
      throw new CaptureError(
        "timeout",
        !overlayLoaded()
          ? "The data layers did not finish loading at export resolution in time."
          : "The map surface did not reach export resolution in time.",
      );
    }
    // Deck redraws on its own loop; a repaint alone does not wake it.
    // The redraw call is deck's public instance API reached through the
    // overlay's internal handle, guarded to a no-op if that handle changes;
    // the read-time validation still catches an unsettled canvas.
    (
      overlay as unknown as { _deck?: { redraw?: (reason: string) => void } }
    )._deck?.redraw?.("export-capture");
    instance.triggerRepaint();
    await new Promise((r) => setTimeout(r, 120));
  }
}

/**
 * Capture the map stack at exactly `target` pixels. The caller owns the
 * surrounding busy state; this owns raising, validating, reading, and
 * restoring. Throws CaptureError; never resolves a wrong-size canvas.
 */
export async function captureAtSize(
  instance: maplibregl.Map,
  overlay: MapLibreOverlay,
  target: CaptureTarget,
  fallbackColor: string,
  /** Whether the deck overlay's layers have all finished loading — the
   * caller owns the layer instances the overlay renders. */
  overlayLoaded: () => boolean = () => true,
): Promise<HTMLCanvasElement> {
  const container = instance.getContainer();
  const cssWidth = container.clientWidth;
  const cssHeight = container.clientHeight;
  if (cssWidth === 0 || cssHeight === 0) {
    throw new CaptureError("unreadable", "The preview has no size yet.");
  }
  const ratio = target.width / cssWidth;
  const restoreRatio = window.devicePixelRatio || 1;
  const buffersAtSize = () =>
    Array.from(container.querySelectorAll("canvas")).every((canvas) => {
      const wantW = Math.round((canvas.clientWidth / cssWidth) * target.width);
      const wantH = Math.round(
        (canvas.clientHeight / cssHeight) * target.height,
      );
      return (
        Math.abs(canvas.width - wantW) <= SIZE_TOLERANCE &&
        Math.abs(canvas.height - wantH) <= SIZE_TOLERANCE
      );
    });
  try {
    instance.setPixelRatio(ratio);
    overlay.setProps({ useDevicePixels: ratio });
    await settled(instance, overlay, overlayLoaded, buffersAtSize);

    return await new Promise<HTMLCanvasElement>((resolve, reject) => {
      instance.once("render", () => {
        try {
          const canvases = Array.from(
            container.querySelectorAll("canvas"),
          );
          const base = canvases[0];
          if (!base) {
            reject(
              new CaptureError("unreadable", "The map surface is not ready."),
            );
            return;
          }
          // Validation before composition: both buffers must actually be at target size in BOTH
          // axes — a clamp or a lagging resize fails here, not in the download (a passing width
          // with a stale height stretches wrong framing into a right-sized PNG). A lost WebGL
          // context "draws" transparency and must fail too, not download a fallback-only map.
          for (const canvas of canvases) {
            const wantW = Math.round((canvas.clientWidth / cssWidth) * target.width);
            const wantH = Math.round(
              (canvas.clientHeight / cssHeight) * target.height,
            );
            if (
              Math.abs(canvas.width - wantW) > SIZE_TOLERANCE ||
              Math.abs(canvas.height - wantH) > SIZE_TOLERANCE
            ) {
              reject(
                new CaptureError(
                  "clamped",
                  `A renderer clamped its buffer (${canvas.className || "data layer"}: ${canvas.width}×${canvas.height} of ${wantW}×${wantH} wanted). The output would not truly be ${target.width}×${target.height}. Retry, or pick a smaller size.`,
                ),
              );
              return;
            }
            const gl =
              canvas.getContext("webgl2") ??
              canvas.getContext("webgl");
            if (gl && gl.isContextLost()) {
              reject(
                new CaptureError(
                  "unreadable",
                  "The map's graphics context was lost. Retry, or reload the page.",
                ),
              );
              return;
            }
          }
          const out = document.createElement("canvas");
          out.width = target.width;
          out.height = target.height;
          const ctx = out.getContext("2d");
          if (!ctx) {
            reject(
              new CaptureError("unreadable", "No 2D context for composition."),
            );
            return;
          }
          ctx.fillStyle = fallbackColor;
          ctx.fillRect(0, 0, out.width, out.height);
          for (const canvas of canvases) {
            try {
              ctx.drawImage(canvas, 0, 0, out.width, out.height);
            } catch {
              reject(
                new CaptureError(
                  "unreadable",
                  "A map canvas could not be read.",
                ),
              );
              return;
            }
          }
          resolve(out);
        } catch (error) {
          reject(
            error instanceof CaptureError
              ? error
              : new CaptureError("unreadable", "The capture failed."),
          );
        }
      });
      instance.triggerRepaint();
    });
  } finally {
    instance.setPixelRatio(restoreRatio);
    overlay.setProps({ useDevicePixels: true });
  }
}
