import type { ViewerControls } from "@/lib/metadata/maps";
import type { ViewTheme } from "./view-theme";

/**
 * Where a page that shows a map to its readers asks for it. The page of a
 * published link asks by the link's token. A preview of the same page asks
 * the operations of somebody signed in, by the map's own id, and says in the
 * body of each that it is one, so they answer as the link's would.
 */
export interface ViewAddresses {
  /** The map itself. */
  view: string;
  /** The numbers on its cards. */
  numbers: string;
  /** A computed layer under a reader's choice, and how far a layer reaches:
   * `{layer}` stands where the layer's id goes. */
  drawing: string;
  extent: string;
  /** Set on a preview, whose every question goes out in a body that says so. */
  preview?: true;
}

export function linkAddresses(token: string): ViewAddresses {
  const base = `/api/published/${encodeURIComponent(token)}`;
  return { view: base, numbers: `${base}/widget-values`, drawing: `${base}/render/{layer}`, extent: `${base}/extent/{layer}` };
}

/** `theme` and `controls` are what a draft would be published with now. Each
 * control is named, on or off: a set that is left out is the saved one. */
export function previewAddresses(mapId: string, theme: ViewTheme, controls: ViewerControls): ViewAddresses {
  const base = `/api/maps/${encodeURIComponent(mapId)}`;
  const asked = new URLSearchParams({ theme });
  for (const [control, on] of Object.entries(controls)) asked.set(`viewerControls[${control}]`, String(on));
  return {
    view: `${base}/preview?${asked}`,
    numbers: `${base}/widget-values`,
    drawing: "/api/layers/{layer}/render",
    extent: "/api/layers/{layer}/extent",
    preview: true,
  };
}

export const layerAddress = (address: string, layerId: string): string => address.replace("{layer}", encodeURIComponent(layerId));

/** The body of a question a page asks, saying that a preview is what asks. */
export const asksAs = (addresses: ViewAddresses, body: object): RequestInit => ({
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify(addresses.preview ? { ...body, preview: true } : body),
});
