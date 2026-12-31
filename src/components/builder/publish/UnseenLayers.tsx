import { listNames } from "../../sharing/share-model";
import type { LayerFieldsStatement } from "./shared-fields";

/** Why readers will not see a layer, as the server states it. */
type Unseen = NonNullable<LayerFieldsStatement["unseen"]>;

/** What the author did not choose comes first. */
const ORDER: Unseen[] = ["unavailable", "failed", "hidden"];

const why = (reason: Unseen, many: boolean): string =>
  reason === "failed" ? (many ? "whose queries fail" : "whose query fails")
    : `which ${many ? "are" : "is"} ${reason === "hidden" ? "hidden" : "not available to you"}`;

/** What stands at such a layer in the list of the layers, as the map's owner
 * reads it or somebody else who works on the map; null where readers see it. */
export function unseenNote(layer: LayerFieldsStatement): string | null {
  switch (layer.unseen) {
    case "hidden": return "hidden, not published";
    case "unavailable": return "not available to you";
    case "failed": return "its query fails";
    default: return null;
  }
}

/** Whether readers go without a layer, as far as the person who looks can
 * tell: readers see what the map's owner can open, so what somebody else
 * cannot open says nothing about them. */
export const keptBack = (layer: LayerFieldsStatement, readOnly: boolean): boolean =>
  layer.unseen !== undefined && !(readOnly && layer.unseen === "unavailable");

/**
 * The layers that readers go without, by name and with the reason, before the
 * map is published and while it is. It stops nobody: a map can well be
 * published without them. A layer that the server knows nothing against, and
 * that this page could not draw, is named with what is known of it.
 */
export function UnseenLayers({ layers, undrawn, published, readOnly, className }: {
  layers: LayerFieldsStatement[];
  /** The ids of the layers that this page could not draw. */
  undrawn: ReadonlySet<string>;
  published: boolean;
  /** On somebody else's map. */
  readOnly: boolean;
  className: string;
}) {
  const back = layers.filter((layer) => keptBack(layer, readOnly));
  const blank = layers.filter((layer) => !layer.unseen && undrawn.has(layer.layerId)).map((layer) => layer.name);
  return <>
    {ORDER.map((reason) => {
      const names = back.filter((layer) => layer.unseen === reason).map((layer) => layer.name);
      return names.length > 0 && (
        <p key={reason} className={className} data-unseen-layers={reason}>
          Readers {published ? "don’t" : "won’t"} see {listNames(names)}, {why(reason, names.length > 1)}.
        </p>
      );
    })}
    {blank.length > 0 && (
      <p className={className} data-unseen-layers="undrawn">
        This page couldn’t draw {listNames(blank)}. Readers may not see {blank.length > 1 ? "them" : "it"} either.
      </p>
    )}
  </>;
}
