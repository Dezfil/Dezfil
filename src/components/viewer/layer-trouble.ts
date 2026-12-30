import { legendName } from "@/lib/style/legend-order";
import { inOneBreath } from "../document-states/named";
import { LAYER_REASONS, layerReason, type Reason } from "./failure-words";
import type { ViewData } from "./PublishedView";
import { isRefusedAsBusy } from "./use-ask-again";

/** What a published page says of the layers that it cannot draw: one card,
 * with an entry for each reason. */
export interface LayerTrouble {
  entries: { ids: string[]; tone: Reason["tone"]; title: string; text: string }[];
  /** Whether another try can bring at least one of them. */
  again: boolean;
  /** All of it in one line, for whoever cannot see the card. */
  aloud: string;
}

const NOTHING_ELSE = "Nothing else is on this map.";

/**
 * The layers that are missing, by their names in the legend; null while there
 * are none. `trying` says that the page asks again by itself for the layers a
 * busy server refused: they are still on their way.
 */
export function layerTrouble(view: ViewData, trying: boolean): LayerTrouble | null {
  const shown = view.layers.filter((layer) => layer.visible);
  const away = view.unavailableLayers ?? [];
  const failed = shown.filter((layer) => !layer.render.ok && !away.includes(layer.id) && !(trying && isRefusedAsBusy(layer)));
  if (failed.length === 0) return null;
  const entries = LAYER_REASONS.flatMap((reason) => {
    const layers = failed.filter((layer) => layerReason(layer.render.error?.code) === reason);
    if (layers.length === 0) return [];
    const names = inOneBreath(layers.map(legendName), 2);
    const missing = layers.length > 1 ? "aren’t shown" : "isn’t shown";
    return [{ ids: layers.map((layer) => layer.id), tone: reason.tone, title: `${names} ${reason.tone === "grey" ? missing : "didn’t load"}`, text: reason.says }];
  });
  // A layer that only the person who previews cannot see is one its readers may.
  const alone = failed.length === shown.length && away.length === 0 && !view.widgets?.length && !view.timeline;
  if (alone) entries[entries.length - 1].text += ` ${NOTHING_ELSE}`;
  return {
    entries,
    again: failed.some((layer) => layerReason(layer.render.error?.code).again),
    aloud: entries.map(({ title, text }) => `${title}. ${text}`).join(" "),
  };
}
