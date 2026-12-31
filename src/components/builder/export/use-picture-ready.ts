"use client";

import { useEffect, useState } from "react";
import { documentFontsSettled, useCountFont, useLabelFont } from "../../map/label-font";

/** What an exported picture can still be waiting for. The render driver's
 * page says these names while it waits. */
export type PictureNeed = "stage" | "map" | "fonts" | "values" | "legend-placement";

/** What has come can still move something, which nothing announces: numbers
 * make the cards taller, a frame later the legend is measured against them
 * and gets another place, and the credit a ground where it then lies on a
 * part. That takes four frames; all has to stand a little longer. */
const FRAMES = 6;

/** Whether something is so, and has been for those frames. */
function useStands(so: boolean): boolean {
  const [stands, setStands] = useState(false);
  useEffect(() => {
    if (!so) return;
    let left = FRAMES, frame = 0;
    const next = () => {
      left -= 1;
      if (left < 0) setStands(true);
      else frame = requestAnimationFrame(next);
    };
    next();
    return () => { cancelAnimationFrame(frame); setStands(false); };
  }, [so]);
  return so && stands;
}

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
export function usePictureReady({ stage, values }: { stage: boolean; values: boolean }): {
  /** Everything has come, and stands. */
  whole: boolean;
  waitsFor: PictureNeed[];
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
  const has: Record<PictureNeed, boolean> = { stage, map, fonts: settled && faces, values, "legend-placement": legend };
  const waitsFor = (Object.keys(has) as PictureNeed[]).filter((need) => !has[need]);
  return { whole: useStands(waitsFor.length === 0), waitsFor, faces, onReadiness: setMap, onLegendPlacementReadiness: setLegend };
}
