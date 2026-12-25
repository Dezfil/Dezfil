"use client";

import { createContext, useContext, type ReactNode } from "react";
import type * as maplibregl from "maplibre-gl";
import { BASEMAP_FALLBACKS, type PreviewBasemaps } from "@/lib/basemap";
import { useTheme } from "../theme";
import { emptyStyle, rootStyleFailed, startingStyle } from "./use-basemap-style";

const PreviewBasemapContext = createContext<PreviewBasemaps>({ light: null, dark: null });

/**
 * What every preview map draws on, as the workspace shell worked it out on
 * the server when the page was served: no preview waits for it, and none can
 * start on a host of its own meanwhile. Outside the shell a preview draws
 * its data on the plain background.
 */
export function PreviewBasemapProvider({ basemaps, children }: { basemaps: PreviewBasemaps; children: ReactNode }) {
  return <PreviewBasemapContext.Provider value={basemaps}>{children}</PreviewBasemapContext.Provider>;
}

/** What a preview map stands on: a style's address, or none, and the plain
 * background's colour under it. */
export interface PreviewGround {
  url: string | null;
  color: string;
}

/** What a preview map stands on in the person's theme. */
export function usePreviewGround(): PreviewGround {
  const basemaps = useContext(PreviewBasemapContext);
  const theme = useTheme().theme === "dark" ? "dark" : "light";
  return { url: basemaps[theme], color: BASEMAP_FALLBACKS[theme] };
}

/** The style a preview map starts on. */
export const previewStyle = (ground: PreviewGround) => startingStyle(ground.url, ground.color);

/**
 * Keeps a preview map usable whatever becomes of its style: one that cannot
 * be loaded (its host does not answer, or has no such style) gives way to
 * the plain background, so the map loads, its data draws and an area can be
 * drawn on it. The first ground is the one the map was made with; the
 * answer moves the map to another.
 */
export function attachPreviewStyle(
  map: maplibregl.Map,
  first: PreviewGround,
  /** Told before the plain background takes a failed style's place. */
  onFailed?: () => void,
): (next: PreviewGround) => void {
  let ground = first, pending = true;
  map.on("style.load", () => { pending = false; });
  map.on("error", (event) => {
    if (ground.url === null || !rootStyleFailed(event, ground.url, pending)) return;
    pending = false;
    onFailed?.();
    map.setStyle(emptyStyle(ground.color));
  });
  return (next) => {
    if (next.url === ground.url && next.color === ground.color) return;
    ground = next;
    pending = true;
    map.setStyle(previewStyle(next));
  };
}
