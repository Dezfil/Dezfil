"use client";

import { useEffect, useState } from "react";
import { documentFontsSettled, useCountFont, useLabelFont } from "../../map/label-font";

/** What an exported picture can still be waiting for. The render driver's
 * page says these names while it waits. */
export type PicturePart = "stage" | "map" | "fonts" | "values" | "legend-placement";

/**
 * When the export composition may be taken as a picture. One rule for both
 * roads: the download from the builder's dialog, and the page that the server
 * photographs.
 *
 * What a host hands to the composition is its own to judge: `stage`, that
 * every layer shown was answered, with its data or with why it has none, and
 * `values`, the same of the widgets. The composition tells the rest through
 * the two handlers: the map stands still with those layers drawn, and the
 * legend is in its place. The labels' faces are asked for here.
 */
export function usePictureParts({ stage, values }: { stage: boolean; values: boolean }): {
  waitsFor: PicturePart[];
  /** The faces a map's labels and counts are drawn in may be used. */
  faces: boolean;
  onReadiness: (ready: boolean) => void;
  onLegendPlacementReadiness: (ready: boolean) => void;
} {
  const [map, setMap] = useState(false);
  const [legend, setLegend] = useState(false);
  const [settled, setSettled] = useState(false);
  const labelFont = useLabelFont("inter"), countFont = useCountFont();
  useEffect(() => {
    let gone = false;
    void documentFontsSettled().then(() => { if (!gone) setSettled(true); });
    return () => { gone = true; };
  }, []);
  const faces = labelFont !== null && countFont !== null;
  const parts: Record<PicturePart, boolean> = { stage, map, fonts: settled && faces, values, "legend-placement": legend };
  return {
    waitsFor: (Object.keys(parts) as PicturePart[]).filter((part) => !parts[part]),
    faces, onReadiness: setMap, onLegendPlacementReadiness: setLegend,
  };
}
