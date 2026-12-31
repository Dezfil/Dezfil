import type { LayerRenderData, LayerRenderGeometryType } from "@/lib/layer-service";
import { getMap, type Layer } from "@/lib/metadata/maps";
import type { LayerFilter } from "@/lib/viz";
import { tileArchiveFields, tileArchiveSignature, type PublishedMapContext } from "@/lib/field-dependencies";
import { tilerUnavailable } from "@/lib/layer-render-copy";
import { ensureTiles } from "./build";
import { tilerAvailable } from "./tiler";
import { tileArchiveInfo } from "./serve";
import { requireTileAccess, type TileAccess } from "./access";
import type { ArtifactInputs } from "@/lib/query/evaluation-inputs";

/**
 * The tiled render response for a simple-features layer over the feature
 * cap, or over Bytes drawn per layer (`overBytes` names that limit): report
 * the build state for the layer's current effective query, kicking a build
 * off when tiles are missing or stale. A failed build is an errored layer;
 * a missing tiler degrades the same way h3 does.
 */
export async function tiledRender(
  layer: Layer,
  filters: LayerFilter[],
  geometryColumn: { name: string; type: string },
  nonGeometryColumns: string[],
  featureCount: number,
  geometryType: LayerRenderGeometryType,
  opts: { liveFiltered?: boolean; published?: boolean; intervals?: readonly string[]; nested?: Readonly<Record<string, string>>; tileAccess?: TileAccess; inputs?: ArtifactInputs; overBytes?: number } = {},
): Promise<LayerRenderData> {
  requireTileAccess(opts.tileAccess, layer.id);
  if (!(await tilerAvailable())) {
    return errored(
      layer.id,
      "tiler_unavailable",
      tilerUnavailable(featureCount, opts.overBytes),
    );
  }
  // One shared archive serves builder and published routes, built with the
  // shared archive's field policy (the published set), resolved here
  // against the map's own context, whichever audience triggered the build.
  // The signature folds into the fingerprint; the published tile
  // authorization recomputes it from the same inputs.
  const mapRecord = getMap(layer.mapId);
  const context: PublishedMapContext = mapRecord
    ? {
        timeline: mapRecord.timeline,
        widgets: mapRecord.widgets,
        widgetsPublished: mapRecord.widgetsPublished,
      }
    : { timeline: null, widgets: [], widgetsPublished: false };
  const archiveColumns = tileArchiveFields(layer, context, nonGeometryColumns);
  const status = ensureTiles(opts.tileAccess!, {
    layerId: layer.id,
    sql: layer.sql,
    // Live filters stay out of the fingerprint: window and slider moves
    // must never look like a data change and rebuild.
    filters,
    geometryColumn: geometryColumn.name,
    columns: archiveColumns,
    projection: tileArchiveSignature(layer, context),
    // The identities the render's own evaluation bound decide freshness.
    inputs: opts.inputs,
  });
  if (status.state === "failed") {
    return errored(
      layer.id,
      status.errorCode ?? "tile_build_failed",
      status.errorCode ? status.error! : `Preparing tiles failed: ${status.error ?? "unknown error"}`,
    );
  }
  const base = {
    layerId: layer.id,
    ok: true,
    mode: "tiled" as const,
    featureCount,
    geometryType,
    ...(opts.liveFiltered ? { liveFiltered: true } : null),
    ...(opts.published ? { publishedFields: archiveColumns } : null),
    ...intervalFieldsAmong(opts.intervals ?? [], archiveColumns),
    ...nestedFieldsAmong(opts.nested ?? {}, archiveColumns),
  };
  if (status.state === "building") {
    return { ...base, tiles: { state: "building" } };
  }
  const info = await tileArchiveInfo(layer.id);
  requireTileAccess(opts.tileAccess, layer.id);
  // The version parameter tells one build's tiles from the next's: a rebuild
  // changes builtAt, which changes every tile URL.
  const version = status.builtAt ? Date.parse(status.builtAt) : 0;
  return {
    ...base,
    tiles: {
      state: "ready",
      url: `/api/layers/${layer.id}/tiles/{z}/{x}/{y}?v=${version}`,
      builtAt: status.builtAt,
      ...(info ?? {}),
    },
  };
}

/** The answer's word on which of the fields it carries are time differences;
 * nothing where none is. A field it does not carry is not named. */
export function intervalFieldsAmong(intervals: readonly string[], carried: readonly string[]): { intervalFields: string[] } | null {
  const names = carried.filter((name) => intervals.includes(name));
  return names.length ? { intervalFields: names } : null;
}

/** The same of the fields that hold lists, rows, maps and documents, each
 * with its type, which says how its values are read. */
export function nestedFieldsAmong(nested: Readonly<Record<string, string>>, carried: readonly string[]): { nestedFields: Record<string, string> } | null {
  const held = carried.filter((name) => Object.hasOwn(nested, name)).map((name) => [name, nested[name]]);
  return held.length ? { nestedFields: Object.fromEntries(held) } : null;
}

export function errored(
  layerId: string,
  code: string,
  message: string,
): LayerRenderData {
  return { layerId, ok: false, error: { code, message } };
}
