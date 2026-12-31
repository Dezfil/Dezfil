import type { UpdateLayerFields } from "@/lib/layer-admission";
import type { Layer } from "@/lib/metadata/maps";
import { labelsAfterWrite, type StoredLabels } from "@/lib/style/legend-keys";
import { namesAfter } from "@/lib/style/typed-names";

/** A write as the store takes it: the labels in the form they are kept in. */
export type StoredLayerFields = Omit<UpdateLayerFields, "legendLabels" | "legendLabelsByKey"> & { legendLabels?: StoredLabels };

/**
 * What a write leaves of the legend's own words. A label stays with what it
 * names, and one whose line the new look does not have is kept for when it is
 * back. A name typed for a channel would name the wrong thing once the channel
 * shows another column or count: that one goes, and no other.
 */
export function withLegendText(layer: Layer, stored: StoredLabels, fields: UpdateLayerFields): StoredLayerFields {
  const { legendLabels, legendLabelsByKey, ...rest } = fields;
  const next = { style: fields.style ?? layer.style, viz: fields.viz ?? layer.viz };
  const labels = labelsAfterWrite({ stored, style: layer.style, viz: layer.viz }, { legendLabels, legendLabelsByKey }, next);
  const names = fields.legendAttrs === undefined && layer.legendAttrs !== null ? namesAfter(layer.legendAttrs, layer, next) : undefined;
  return {
    ...rest,
    ...(labels !== undefined ? { legendLabels: labels } : {}),
    ...(names !== undefined ? { legendAttrs: names } : {}),
  };
}

/** A layer as a history step records it: its labels in the form they are
 * stored in, so that going back gives that form back. */
export function recordedLayer(layer: Layer, stored: StoredLabels): Record<string, unknown> {
  const recorded: Record<string, unknown> = { ...layer, legendLabels: stored };
  delete recorded.legendLabelsByKey;
  return recorded;
}
