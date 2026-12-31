import { notifyPicture } from "@/lib/pictures/hooks";
import { documentFacts, type DocumentFacts } from "./metadata/document-facts";
import { recordDocumentChanges } from "@/lib/metadata/revisions";
import { mapEvaluation, type DatasetScope } from "@/lib/query/access";
import type { AccountScope } from "@/lib/auth/scope";
import { answeredLayer, requireLayerFor } from "./layer-access";
import {
  admitLayerCommit,
  admitLayerUpdate,
  type UpdateLayerFields,
} from "./layer-admission";
import { ApiError } from "@/lib/api/errors";
import {
  isBoundedOutcome,
} from "@/lib/query/bounded";
import {
  aggregatedFill,
  filterSettledAggregatedFill,
  priorAggregatedFill,
} from "./aggregate-fill";
import { clearedPaintFacts } from "./layer-paint-facts";
import {
  effectiveSql,
} from "@/lib/query/compile";
import { inspectLayerGeometry } from "@/lib/layer-geometry";
import {
  updateLayerFields,
  type Layer,
} from "@/lib/metadata/maps";
import { storedLegendLabels } from "@/lib/metadata/map-queries";
import { metadataDb } from "@/lib/metadata/db";
import {
  recordStep,
  diffImages,
  stableJson,
} from "@/lib/metadata/history";
import { instanceDefaults, newLayerLook } from "@/lib/settings/defaults";
import { computeSizeScale } from "@/lib/style/classify";
import { styleForType } from "@/lib/style/starting-sizes";
import {
  AGG_ELEV,
  isAggregated,
  isOdViz,
  type LayerFilter,
  type AggregatedViz,
  type CellElevation,
} from "@/lib/viz";
import { recordedLayer, withLegendText } from "./layer-legend-text";

export async function deriveAndCommitUpdate(
  scope: AccountScope,
  id: string,
  fields: UpdateLayerFields,
  opts: { groupId?: string | null; signal?: AbortSignal; expectedRevision?: unknown } = {},
): Promise<Layer & DocumentFacts> {
  // Admission (layer-admission.ts): the layer under the acting scope,
  // changed SQL that still draws geometry, a valid style normalized, and
  // the references this request introduces resolving against the schema
  // as it leaves it, all before the derivations below.
  const admitted = await admitLayerUpdate(scope, id, fields, opts.signal, opts.expectedRevision);
  const layer = admitted.layer, evaluation = mapEvaluation(scope, layer.mapId);
  fields = admitted.fields;
  // What the caller sent is its statement, paints and their facts
  // included; the derivations below may add members it did not send.
  const sent = { style: fields.style !== undefined, viz: fields.viz !== undefined };
  // A repeated write of the same filter image is a true no-op: in
  // particular, it must not turn into a classification-only history step.
  // stableJson makes this insensitive to object key order at the API edge.
  const filtersChanged =
    fields.filters !== undefined &&
    stableJson(fields.filters) !== stableJson(layer.filters);
  if (
    fields.viz !== undefined &&
    fields.viz.type !== "points" &&
    !isOdViz(fields.viz)
  ) {
    // Hexbin, grid, and heatmap draw point results; line and polygon layers
    // keep simple rendering. Arc/line ignore the primary geometry entirely
    // — their endpoints are mapped.
    const inspection = await inspectLayerGeometry(evaluation,
      fields.sql ?? layer.sql,
      opts.signal,
    );
    if (inspection.geometryType && !/POINT|MIXED/.test(inspection.geometryType)) {
      throw new ApiError(
        "invalid_request",
        `The "${fields.viz.type}" visualization needs point geometries; this layer has ${inspection.geometryType.toLowerCase()}s.`,
        400,
      );
    }
    if (isAggregated(fields.viz)) {
      const viz = { ...fields.viz };
      if (filtersChanged) {
        // Filters reshape the aggregate distribution just as surely as an
        // aggregation edit. Settle the authoritative stored fill over the
        // complete next filter set; previews deliberately keep the old fill
        // only until this mutation is accepted.
        viz.fill = await filterSettledAggregatedFill(evaluation,
          {
            sql: fields.sql ?? layer.sql,
            filters: fields.filters ?? layer.filters,
            viz,
          },
          inspection.geometryColumn,
          viz.fill ?? priorAggregatedFill(layer),
          fields.style ?? layer.style,
          opts.signal,
        );
      } else if (viz.fill === undefined) {
        // The aggregation changed, so its value distribution did too: assign
        // a fill over the aggregate value, keeping any prior ramp choices
        // (classification applies to the aggregate value).
        viz.fill = await aggregatedFill(evaluation,
          {
            sql: fields.sql ?? layer.sql,
            filters: fields.filters ?? layer.filters,
            viz,
          },
          inspection.geometryColumn,
          priorAggregatedFill(layer),
          fields.style ?? layer.style,
          opts.signal,
        );
      }
      // The extrusion's domain follows the same truthfulness rule as the
      // fill: any query-shaping change re-resolves it; a pure height
      // change reuses the prior domain instead of re-aggregating.
      if (viz.elevation) {
        const prior = isAggregated(layer.viz)
          ? layer.viz.elevation
          : undefined;
        const unchangedQuery =
          !filtersChanged &&
          fields.sql === undefined &&
          prior?.domain !== undefined &&
          isAggregated(layer.viz) &&
          layer.viz.cellKm === viz.cellKm &&
          layer.viz.type === viz.type &&
          JSON.stringify(prior.aggregate) ===
            JSON.stringify(viz.elevation.aggregate);
        viz.elevation = unchangedQuery
          ? { ...viz.elevation, domain: prior!.domain }
          : await settledElevation(evaluation,
              {
                sql: fields.sql ?? layer.sql,
                filters: fields.filters ?? layer.filters,
                viz,
              },
              inspection.geometryColumn,
              opts.signal,
            );
      }
      fields = { ...fields, viz };
    }
  }

  // A filters-only update still changes the values behind a hex/grid fill.
  // Fold the newly classified viz into the same write so history can never
  // expose a filters/classification mismatch. effectiveSql inside the helper
  // receives every durable filter, including ones delegated live at render
  // time.
  if (
    filtersChanged &&
    fields.viz === undefined &&
    isAggregated(layer.viz)
  ) {
    const inspection = await inspectLayerGeometry(evaluation,
      fields.sql ?? layer.sql,
      opts.signal,
    );
    const viz = { ...layer.viz };
    viz.fill = await filterSettledAggregatedFill(evaluation,
      {
        sql: fields.sql ?? layer.sql,
        filters: fields.filters ?? layer.filters,
        viz,
      },
      inspection.geometryColumn,
      viz.fill,
      fields.style ?? layer.style,
      opts.signal,
    );
    if (viz.elevation) {
      viz.elevation = await settledElevation(evaluation,
        {
          sql: fields.sql ?? layer.sql,
          filters: fields.filters ?? layer.filters,
          viz,
        },
        inspection.geometryColumn,
        opts.signal,
      );
    }
    fields = { ...fields, viz };
  }

  // A stored paint the write keeps loses its whole-number fact when the
  // SQL behind it changes.
  fields = { ...fields, ...clearedPaintFacts(layer, fields, sent) };

  // A label's source must match the visualization: aggregated cells label
  // themselves with their value, simple features need a column. The one the
  // features are labeled by stays while cells are drawn, as their colors do,
  // and nothing reads it there (effectiveStyle). One sent along with cells was
  // not checked, and is not stored. A label without a column has nothing to say
  // on features. Normalized here so the UI, the API, and the assistant all get
  // the same rule.
  {
    const nextViz = fields.viz ?? layer.viz;
    const nextStyle = fields.style ?? layer.style;
    if (nextStyle.label) {
      if (
        isAggregated(nextViz) &&
        nextStyle.label.attribute !== undefined &&
        nextStyle.label.attribute !== layer.style.label?.attribute
      ) {
        const label = { ...nextStyle.label };
        delete label.attribute;
        fields = { ...fields, style: { ...nextStyle, label } };
      } else if (
        !isAggregated(nextViz) &&
        nextStyle.label.attribute === undefined
      ) {
        const style = { ...nextStyle };
        delete style.label;
        fields = { ...fields, style };
      }
    }
  }

  // A type that the size of the layer's marks would not show starts with its
  // own, for the UI, the API and the assistant alike. Sizes sent along stay.
  if (fields.viz !== undefined && fields.viz.type !== layer.viz.type && !sent.style) {
    const look = newLayerLook(instanceDefaults());
    // Only arcs and lines have a width that a path has too.
    const path = isOdViz(layer.viz) !== isOdViz(fields.viz) &&
      /LINE/.test((await inspectLayerGeometry(evaluation, fields.sql ?? layer.sql, opts.signal)).geometryType ?? "");
    const style = styleForType(fields.style ?? layer.style, layer.viz, fields.viz, look, path);
    if (style) fields = { ...fields, style };
  }

  const stored = withLegendText(layer, storedLegendLabels(id), fields);

  const committed = metadataDb().transaction(() => {
    // The accepted basis must still be the one used for validation and
    // derivation. Permission and SQL admission are rechecked first.
    const prior = admitLayerCommit(scope, id, layer, fields, opts.expectedRevision);
    const before = recordedLayer(prior, storedLegendLabels(id));
    updateLayerFields(id, stored);
    const fresh = requireLayerFor(scope, id, "edit");
    // Record what actually changed, as stored — post-normalization, so a
    // redo re-applies exactly what this write produced. The keys cover
    // the request plus the coupled adjustments folded into it above; a write that changes nothing records nothing.
    const keys = Object.keys(stored).filter(
      (k) => (stored as Record<string, unknown>)[k] !== undefined,
    );
    const diff = diffImages(
      before,
      recordedLayer(fresh, storedLegendLabels(id)),
      keys,
    );
    if (diff) {
      recordDocumentChanges(scope, [{ kind: "map", id: layer.mapId }]);
      recordStep({
        mapId: layer.mapId,
        scope: "layer",
        targetId: id,
        op: "update",
        before: diff.before,
        after: diff.after,
        groupId: opts.groupId,
      }, metadataDb(), scope);
    }
    // The answer carries the label's fallbacks for the map's basemap; the
    // history above compared the stored layer, never this.
    return { ...answeredLayer(fresh), ...documentFacts({ kind: "map", id: layer.mapId }) };
  })();
  notifyPicture(layer.mapId);
  return committed;
}

/**
 * Resolve the extrusion's value range over the cells, so a height means
 * the same thing across the whole layer. When it cannot resolve (bad
 * attribute, empty result), the extrusion drops rather than render
 * heights that lie.
 */
async function settledElevation(
  scope: DatasetScope,
  input: { sql: string; filters: LayerFilter[]; viz: AggregatedViz },
  geometryColumn: string,
  signal?: AbortSignal,
): Promise<CellElevation | undefined> {
  const elevation = input.viz.elevation;
  if (!elevation) return undefined;
  try {
    const sql = effectiveSql(input, geometryColumn);
    const scale = await computeSizeScale(scope,
      sql,
      AGG_ELEV,
      [0, elevation.height],
      signal,
    );
    return { ...elevation, domain: scale.domain };
  } catch (error) {
    // A timed-out or cancelled evaluation is not a resolution failure —
    // dropping the extrusion would present the bound as a settled answer.
    if (isBoundedOutcome(error)) throw error;
    return undefined;
  }
}
