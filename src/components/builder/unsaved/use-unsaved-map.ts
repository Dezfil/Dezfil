"use client";

import { useCallback, useMemo, useState } from "react";
import type { MapWithLayers } from "@/lib/metadata/maps";
import type { MapWidget } from "@/lib/widgets";
import type { KeptChanges } from "../builder-drafts";
import { useUnsavedDrawing } from "../draw/draft";
import { useTypedParts } from "../../ui/typed-parts";
import type { LegendLiveText } from "../LegendTab";
import { drawingChanges, layerFieldChanges, mapChanges, typedNameChange, withTypedLegend } from "./map-changes";
import { NOTHING_UNSAVED, type UnsavedOnMap } from "./marks";
import { withTypedParts } from "./typed-over";

/** What a refused save left on this page, for the cards, their list and the
 * marks. Nothing before a refusal: a save on its way is not unsaved work, and
 * neither is what is being typed while the map can still be saved. */
export function useUnsaved({ stale, lost, kept, saved, held, typed }: {
  stale: boolean;
  /** No reload brings the map back to this page to be changed. */
  lost: boolean;
  /** What was refused while the map can still be saved. */
  kept: KeptChanges | null;
  saved: MapWithLayers | null;
  held: MapWithLayers | null;
  typed: Record<string, LegendLiveText>;
}): Omit<UnsavedOnMap, "saver" | "ask"> {
  const [open, setOpen] = useState<MapWidget | null>(null);
  const drawing = useUnsavedDrawing();
  const [name, setName] = useState<{ of?: string; typed: string } | null>(null);
  const of = held?.id, typedName = name && name.of === of ? name.typed : null;
  const onTypeName = useCallback((typed: string) => setName({ of, typed }), [of]);
  const parts = useTypedParts(stale);
  return useMemo(() => {
    const told = { onOpenWidget: setOpen, typedName, onTypeName };
    const said = held && withTypedParts(held, parts);
    const now = stale ? (saved && said ? { saved, held: said.held, typed, open } : null) : kept && { saved: kept.saved, held: kept.held, typed: {}, open: null };
    if (!now) return { ...NOTHING_UNSAVED, ...told };
    const before = new Map(now.saved.layers.map((layer) => [layer.id, layer]));
    const [was, is] = [now.saved.timeline, now.held.timeline];
    const docked = JSON.stringify(was) !== JSON.stringify(is) ? [was?.layerId, is?.layerId] : [];
    return {
      // A finished shape goes on to the map that a reload brings. Only what
      // no reload keeps is lost: the shape that is not finished, and all of
      // them where the map takes nothing more from this person.
      changes: [...mapChanges(now), ...(stale ? [...said!.rows, ...typedNameChange(typedName, now.held), ...drawingChanges(lost ? drawing : { ...drawing, shapes: 0 })] : [])],
      shapes: stale && !lost ? drawing.shapes : 0,
      layers: new Map(now.held.layers.flatMap((layer) => {
        const was = before.get(layer.id), after = withTypedLegend(layer, (now.typed as typeof typed)[layer.id]);
        // The timeline is switched on where the layer's filter stands.
        const fields = was ? [...layerFieldChanges(was, after), ...(docked.includes(layer.id) ? [{ path: "timeline", words: "" }] : [])] : [];
        return was && fields.length ? [[layer.id, { before: was, after, fields }] as const] : [];
      })),
      ...told,
    };
  }, [stale, lost, kept, saved, held, typed, open, drawing, typedName, onTypeName, parts]);
}
