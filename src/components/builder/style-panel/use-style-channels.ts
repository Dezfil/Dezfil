"use client";

import { useCallback, useState } from "react";
import type { FillPaint, SizeScale } from "@/lib/style/style";
import type { ClassifyMethod } from "@/lib/style/classify";
import { readApiError, readApiFailure } from "../../api";
import type { ClassifyRequest } from "./PaintControls";

/** A request the server can send as it is: its method named. */
export type NamedClassifyRequest = ClassifyRequest & { method: ClassifyMethod };

/** Gives a paint the colors of another palette, or its own back to front, and
 * leaves its values, boundaries and range as they are. */
export type Recolor = (paint: FillPaint, colors: { palette?: string; reversed?: boolean }) => Promise<FillPaint | null>;

/**
 * The style panel's server-side styling channels: classify a paint, color
 * one anew, resolve a size scale — and own the one failure state both write, so
 * the panel renders it without holding it.
 */
export function useStyleChannels(layerId: string): {
  busy: boolean;
  channelError: string | null;
  dismissChannelError: () => void;
  classify: (req: NamedClassifyRequest, fallback?: ClassifyMethod) => Promise<FillPaint | null>;
  recolor: Recolor;
  resolveScale: (
    attribute: string,
    range: [number, number],
    unit?: "px" | "m",
  ) => Promise<SizeScale | null>;
} {
  const [busy, setBusy] = useState(false);
  const [channelError, setChannelError] = useState<string | null>(null);

  /** Classify a paint server-side (fill or outline). With a fallback, a
   * refusal of the data under the asked method (Natural on values that
   * are all the same) asks again with the fallback; a permission,
   * cancellation or resource failure is shown as it is. */
  const classify = useCallback(
    async (req: NamedClassifyRequest, fallback?: ClassifyMethod): Promise<FillPaint | null> => {
      setBusy(true);
      setChannelError(null);
      const post = (body: NamedClassifyRequest) => fetch(`/api/layers/${layerId}/fill`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      try {
        let response = await post(req);
        if (fallback && response.status === 400 && (await readApiFailure(response.clone())).code === "invalid_request") {
          response = await post({ ...req, method: fallback });
        }
        if (response.ok) return (await response.json()) as FillPaint;
        setChannelError(await readApiError(response));
        return null;
      } finally {
        setBusy(false);
      }
    },
    [layerId],
  );

  const recolor = useCallback<Recolor>(
    async (paint, colors) => {
      setBusy(true);
      setChannelError(null);
      try {
        const response = await fetch(`/api/layers/${layerId}/recolor`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ paint, ...colors }),
        });
        if (response.ok) return (await response.json()) as FillPaint;
        setChannelError(await readApiError(response));
        return null;
      } finally {
        setBusy(false);
      }
    },
    [layerId],
  );

  /** Resolve a size scale's domain server-side (meters for the extrusion
   * channel). */
  const resolveScale = useCallback(
    async (
      attribute: string,
      range: [number, number],
      unit: "px" | "m" = "px",
    ): Promise<SizeScale | null> => {
      setBusy(true);
      setChannelError(null);
      try {
        const response = await fetch(`/api/layers/${layerId}/scale`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ attribute, range, unit }),
        });
        if (response.ok) return (await response.json()) as SizeScale;
        setChannelError(await readApiError(response));
        return null;
      } finally {
        setBusy(false);
      }
    },
    [layerId],
  );

  const dismissChannelError = useCallback(() => setChannelError(null), []);

  return { busy, channelError, dismissChannelError, classify, recolor, resolveScale };
}
