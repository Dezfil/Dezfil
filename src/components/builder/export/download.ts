import { toCanvas } from "html-to-image";
import {
  resolveMapScale,
  type ExportImageDefinition,
} from "@/lib/export/image-definition";
import { downloadName } from "@/lib/export/download-name";
import type { CaptureAtSize } from "../../map/capture";

/**
 * The download pipeline: the map stack captured at full resolution,
 * then the preview's own overlay DOM — widget rail, title, legend and
 * attribution — rasterized at the same scale factor and composited over
 * it. The rasterized nodes ARE the preview nodes, so "what is inside the
 * frame is the image" holds for the overlays by construction
 * (spike-validated), and so does what lies on what.
 *
 * Everything here throws on failure — the card owns the busy state and
 * the visible error with retry. A silent no-op is the defect class this
 * feature exists to end.
 */

export interface ComposeInput {
  capture: CaptureAtSize;
  definition: ExportImageDefinition;
  mapName: string;
  /** The frame-sized chrome layer: widget rail, title, legend, attribution.
   * One node, one raster — absolutely-positioned children keep their anchors
   * because their positioned ancestor travels with them. */
  chrome: HTMLElement | null;
}

/** Rasterize a DOM node at `pixelRatio`, with the wrapping cache-buster
 * html-to-image needs disabled — same-origin fonts and styles only. */
async function rasterize(
  node: HTMLElement,
  pixelRatio: number,
): Promise<HTMLCanvasElement> {
  try {
    return await toCanvas(node, { pixelRatio, cacheBust: false });
  } catch {
    throw new Error(
      "An overlay could not be rendered into the image. Try again, and " +
        "report it if it persists.",
    );
  }
}

export async function composeAndDownload(input: ComposeInput): Promise<void> {
  const { definition: def } = input;
  // One scale for everything: output pixels per composition pixel. This
  // is a number the definition carries, not something measured off the
  // screen — the preview is displayed scaled, so an on-screen rectangle
  // is no longer the composition's size, and reading one here would
  // silently shrink every overlay by the display factor.
  const scale = resolveMapScale(def);

  // The map first — captured at exactly the output size, validated.
  const out = await input.capture({
    width: def.size.width,
    height: def.size.height,
  });
  const ctx = out.getContext("2d");
  if (!ctx) throw new Error("The image could not be composed.");

  // The chrome layer spans the frame, so it draws edge to edge.
  if (input.chrome) {
    const raster = await rasterize(input.chrome, scale);
    ctx.drawImage(raster, 0, 0, def.size.width, def.size.height);
  }

  const blob = await new Promise<Blob | null>((resolve) =>
    out.toBlob((b) => resolve(b), "image/png"),
  );
  if (!blob) {
    throw new Error(
      "The browser could not encode the image at this size. Try a " +
        "smaller output width.",
    );
  }

  const url = URL.createObjectURL(blob);
  try {
    const a = document.createElement("a");
    a.href = url;
    a.download = downloadName(input.mapName, "png", "map");
    a.click();
  } finally {
    // Give the click a beat before revoking; revoking synchronously can
    // cancel the download in some engines.
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
  }
}
