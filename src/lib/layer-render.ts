import type { DuckDBConnection } from "@duckdb/node-api";
import { namedSql } from "@/lib/query/named-sql";
import { isGeometryColumn } from "@/lib/geometry-column";
import { recordedInputs } from "@/lib/query/evaluation-inputs";
import { tiledRender, errored, intervalFieldsAmong, nestedFieldsAmong } from "./tiles/render";
import type { TileAccess } from "./tiles/access";
import type { DatasetScope } from "./query/access";
import { limits } from "./limits";
import { ApiError } from "./api/errors";
import { namesReference, safeEngineMessage } from "./query/engine-message";
import { boundedEvaluation, EvaluationCancelled } from "./query/bounded";
import { effectiveSql, filteredSql, wrappable, OD_GEOMETRY } from "./query/compile";
import type { Layer } from "./metadata/maps";
import { AGG_COUNT, AGG_ELEV, endsNeeded, isAggregated, isOdViz, type LayerFilter, type LayerViz } from "./viz";
import { DRAWS_EVERY_FEATURE } from "./viz-limits";
import { publishedFieldsFor, type PublishedMapContext } from "./publish/published-fields";
import { renderCapRefusal, templateRenderBytesRefusal, templateRenderCapRefusal } from "./layer-render-copy";
import { lostGeometry } from "./lost-geometry";
import { isTemplateDocumentId } from "./templates/ids";
import { liveRenderFilters, renderFilters } from "./layer-render-filters";
import { unreadableFilter } from "./live-filter-columns";
import { privateRenderFields } from "./layer-render-fields";
import type { PrivateMapContext } from "./field-dependencies";
import { layerEvaluation } from "./query/context";
import { buildInlineAnswer } from "./query/render-features";
import { buildInlineText } from "./query/render-text";
import { renderBytesExceeded } from "./query/render-budget";
import { knownOutcome, knownOverLimit, rememberFit, rememberOverLimit, type OverLimitAnswer } from "./render-over-limit";
import { isNestedType } from "./nested-text";
import { drawingsRead, type DrawingVersion } from "./sketch/version";

function ident(s: string): string { return `"${s.replace(/"/g, '""')}"`; }

/** How a tiled layer stands: preparing in the background, ready
 * with a tile URL template, or — as an errored layer — failed. */
export interface LayerTiles {
  state: "building" | "ready";
  /** Present when ready: a template with {z}/{x}/{y} placeholders. */
  url?: string;
  /** Present when ready: [west, south, east, north] of the tiled data. */
  bounds?: [number, number, number, number];
  minZoom?: number;
  maxZoom?: number;
  builtAt?: string;
}

/** Canonical geometry family of one successful render result. Multi-geometry
 * variants collapse into their simple family; empty or unsupported results
 * are unknown rather than guessed from the column's generic DuckDB type. */
export type LayerRenderGeometryType =
  | "POINT"
  | "LINESTRING"
  | "POLYGON"
  | "MIXED"
  | null;

export interface LayerRenderData {
  layerId: string;
  ok: boolean;
  /** Inline carries the GeoJSON itself; tiled points at served tiles. */
  mode?: "inline" | "tiled";
  /** Present when ok and inline: a GeoJSON FeatureCollection of the result. */
  geojson?: unknown;
  featureCount?: number;
  /** Canonical family of the effective result, independent of render mode. */
  geometryType?: LayerRenderGeometryType;
  /** Present when ok and tiled. */
  tiles?: LayerTiles;
  /** True when the data ships without the layer's live filters
   * — the client enforces them on the GPU. Absent = every filter is
   * already applied in the SQL. */
  liveFiltered?: boolean;
  /** Present on published-audience renders: the effective
   * published field set the properties carry — what the assembly filters
   * the interaction lists through, so the response never names a field
   * the wire lacks. */
  publishedFields?: string[];
  /** The drawings the layer reads, each in the state this answer shows: for
   * tiles the one they were made from, and absent while they are being made.
   * Only for a caller that asked, and only where the layer reads one. */
  drawings?: DrawingVersion[];
  /** Present when any of the properties is a time difference: their names.
   * The values are the engine's text, `1 day 02:00:00`, which for a short one
   * looks like a time of day, so whoever shows them has to be told. */
  intervalFields?: string[];
  /** Present when any of the properties holds lists, rows, maps or JSON
   * documents: the type of each one's column. Inline their values are nested,
   * in tiles they are the text of their JSON. */
  nestedFields?: Record<string, string>;
  /** Present where the layer, with every filter it has, is past the limits
   * of one drawing: the types that draw every feature and so cannot draw this
   * one. It speaks for the layer, whatever type it is drawn as now. */
  tooLargeFor?: LayerViz["type"][];
  /** Present when not ok: why the layer cannot render right now. */
  error?: { code: string; message: string };
}

function renderGeometryType(types: string[]): LayerRenderGeometryType {
  if (types.length === 0) return null;
  const families = types.map((type) => {
    if (type === "POINT" || type === "MULTIPOINT") return "POINT" as const;
    if (type === "LINESTRING" || type === "MULTILINESTRING") {
      return "LINESTRING" as const;
    }
    if (type === "POLYGON" || type === "MULTIPOLYGON") {
      return "POLYGON" as const;
    }
    return null;
  });
  if (families.some((family) => family === null)) return null;
  return families.every((family) => family === families[0])
    ? families[0]
    : "MIXED";
}

/** The limits a render draws within. */
export interface RenderLimits {
  /** Features drawn per layer (the render cap). */
  features: number;
  /** Bytes drawn per layer. */
  bytes: number;
}

/** Options for a published-audience render: with the map's
 * context supplied, feature properties carry exactly the layer's effective
 * published field set. Absent (every builder lane), properties carry what
 * the layer and its map read, by the private field policy. */
export interface RenderLayerOpts {
  published?: PublishedMapContext;
  tileAccess?: TileAccess;
  /** The map's timeline and widgets, given rather than read from the
   * layer's map: a template being admitted has no map to read yet. */
  context?: PrivateMapContext;
  /** The limits to draw within, given rather than this instance's: a
   * template's admission holds every instance to the defaults. */
  limits?: RenderLimits;
  /** Asked on the evaluation's own connection once the layer is drawn, for
   * what only that connection can tell of it: an inline answer is complete,
   * a tiled one has its archive or waits for it. The columns are the ones
   * the query gives beside its geometries. */
  drawn?: (conn: DuckDBConnection, mode: "inline" | "tiled", columns: string[]) => Promise<void>;
  /** Names the drawings the answer shows and their states. */
  drawings?: boolean;
  /** Takes a complete inline answer as the JSON it goes out as, where the
   * engine can write it, which costs a third of building it here. The answer
   * returned then says what it is and holds no features. */
  written?: (json: Buffer<ArrayBuffer>) => void;
  /** What a reader has selected: rows of the layer's own result, before its
   * filters and its cells. */
  selections?: LayerFilter[];
  /** Told what refused the layer, whose errored answer keeps only the words. */
  refused?: (error: unknown) => void;
}

/**
 * Render data for one layer. Failures are returned, not thrown: a layer whose
 * table was deleted (or whose result exceeds the render cap or the byte limit
 * where no other road carries it) enters a visible errored state while the
 * rest of the map keeps working.
 */
export async function renderLayer(
  scope: DatasetScope,
  layer: Layer,
  signal?: AbortSignal,
  opts: RenderLayerOpts = {},
): Promise<LayerRenderData> {
  // A map no one can read is the caller's refusal, never an errored layer.
  scope = layerEvaluation(scope, layer);
  try {
    return await layerAnswer(scope, layer, signal, opts);
  } catch (error) {
    // A departed caller gets nothing, not an errored layer: the envelope
    // is for states a viewer will look at, and nobody is looking.
    if (error instanceof EvaluationCancelled) throw error;
    opts.refused?.(error);
    return errored(
      layer.id,
      error instanceof ApiError ? error.code : "sql_error",
      error instanceof Error
        ? namesReference(error) ? error.message : safeEngineMessage(error.message)
        : "The layer could not render.",
    );
  }
}

/**
 * A layer's render as `renderLayer` answers it, with what the evaluation
 * itself refuses (the engine's errors, a deadline, the memory budget, a
 * dataset no longer there) thrown rather than turned into an errored layer,
 * for a caller that answers them itself. The render's own decisions (no
 * geometry, over the render cap or the byte limit) are still errored
 * layers.
 */
export async function layerAnswer(
  scope: DatasetScope,
  layer: Layer,
  signal?: AbortSignal,
  opts: RenderLayerOpts = {},
): Promise<LayerRenderData> {
  scope = layerEvaluation(scope, layer);
  const caps: RenderLimits = opts.limits ?? { features: limits.renderCapFeatures, bytes: limits.renderCapBytes };
  return boundedEvaluation(async (conn, bounds) => {
    const compiledSql = filteredSql(await namedSql(conn, layer.sql), opts.selections ?? []);
    const aggregated = isAggregated(layer.viz);
    const rawSub = `(${wrappable(compiledSql)}) AS q`;
    const described = await conn.runAndReadAll(
      `DESCRIBE SELECT * FROM ${rawSub}`,
    );
    const columns = (
      described.getRowObjects() as unknown as {
        column_name: string;
        column_type: string;
      }[]
    ).map((c) => ({ name: c.column_name, type: c.column_type }));
    const rawGeomCol = columns.find((c) => isGeometryColumn(c.type));
    if (!rawGeomCol) {
      return errored(
        layer.id,
        "invalid_request",
        lostGeometry(conn, scope),
      );
    }
    const needed = endsNeeded(layer.viz);
    if (needed) return errored(layer.id, "invalid_request", needed);

    // The effective query is the layer's SQL refined by its filters, then
    // aggregated by its viz. Live filters stay out of the query and ship
    // to the client instead — the cap applies to what is actually drawn,
    // which for a live-filtered layer is the undelegated result (the dock
    // decision, generalized).
    let filters = renderFilters(layer, opts.context?.timeline);
    let liveFiltered = filters.length !== layer.filters.length;
    // Asked only where the browser has the filters in the end: the engine
    // reads some that it cannot, and says itself what it cannot read.
    const unreadable = async () => {
      const why = liveFiltered ? await unreadableFilter(conn, liveRenderFilters(layer, opts.context?.timeline), columns, rawSub) : null;
      return why === null ? null : errored(layer.id, "invalid_request", why);
    };
    const od = isOdViz(layer.viz);
    const geomName = aggregated
      ? "geometry"
      : od
        ? OD_GEOMETRY
        : rawGeomCol.name;
    const geom = ident(geomName);
    // Properties carry the non-geometry columns the audience reads —
    // additional geometry columns (O→D endpoints and beyond) stay out of
    // tooltips. A builder render carries what the layer and its map use
    // (the private policy); a published-audience render carries the
    // effective published field set. Aggregated results are exactly
    // their computed columns on every audience.
    const nonGeometry = columns.filter(
      (c) => !c.type.startsWith("GEOMETRY"),
    );
    const names = nonGeometry.map((c) => c.name);
    const carried = new Set(
      opts.published
        ? publishedFieldsFor(layer, opts.published, names)
        : privateRenderFields(layer, names, opts.context),
    );
    const propsCols = aggregated
      ? [
          { name: "value" },
          { name: "count" },
          // The reserved extrusion value rides along when configured;
          // the canvas keeps it out of tooltips.
          ...(isAggregated(layer.viz) && layer.viz.elevation
            ? [{ name: AGG_ELEV }]
            : []),
        ]
      : nonGeometry.filter((c) => carried.has(c.name));
    const publishedFields = opts.published
      ? { publishedFields: propsCols.map((c) => c.name) }
      : null;
    const intervals = aggregated ? [] : nonGeometry.filter((c) => c.type === "INTERVAL").map((c) => c.name);
    const nested = aggregated ? {} : Object.fromEntries(nonGeometry.filter((c) => isNestedType(c.type)).map((c) => [c.name, c.type]));
    const carriedNames = propsCols.map((c) => c.name);
    const readBy = { ...intervalFieldsAmong(intervals, carriedNames), ...nestedFieldsAmong(nested, carriedNames) };
    const subFor = (fs: LayerFilter[]) =>
      `(${effectiveSql(
        { sql: compiledSql, filters: fs, viz: layer.viz },
        rawGeomCol.name,
      )}) AS q`;
    const summarize = async (s: string) => {
      const counted = await conn.runAndReadAll(
        `SELECT ST_GeometryType(${geom}) AS geometry_type, count(*) AS n,
                ${aggregated ? `sum(${ident(AGG_COUNT)})` : "count(*)"} AS held
         FROM ${s} WHERE ${geom} IS NOT NULL GROUP BY 1`,
      );
      const rows = counted.getRowObjects() as unknown as {
        geometry_type: string;
        n: bigint | number;
        held: bigint | number;
      }[];
      const total = (of: "n" | "held") => rows.reduce((sum, row) => sum + Number(row[of]), 0);
      return {
        featureCount: total("n"),
        /** The features the layer has, which its cells hold. */
        held: total("held"),
        geometryType: renderGeometryType(
          rows.map((row) => String(row.geometry_type)),
        ),
      };
    };

    const drawings = () => {
      const read = opts.drawings ? drawingsRead(conn) : [];
      return read.length > 0 ? { drawings: read } : null;
    };

    let sub = subFor(filters);
    let { featureCount, geometryType, held } = await summarize(sub);

    // The answer is built while it is read, under Bytes drawn per layer:
    // an answer over the limit is refused before it is complete, never
    // after (see query/render-features). Null is that refusal. A refusal
    // is remembered for this exact answer for half a minute from the read,
    // so asking again within it (a tile poll, a reload) takes the road
    // without reading up to the limit again.
    let tooLarge: Pick<LayerRenderData, "tooLargeFor"> | null = null;
    const asked = (from: string, live: boolean): OverLimitAnswer => ({
      layerId: layer.id,
      from,
      properties: propsCols.map((c) => c.name),
      envelope: [geometryType, live, publishedFields, readBy, tooLarge],
      inputs: recordedInputs(conn),
      limit: caps.bytes,
    });
    const inline = async (from = sub, live = liveFiltered, written = opts.written) => {
      const answer = asked(from, live);
      if (knownOverLimit(answer)) return null;
      const rows = { from, geometry: geom, properties: answer.properties };
      const compose = (features: unknown[], count: number) => ({
        layerId: layer.id,
        ok: true,
        mode: "inline" as const,
        geojson: { type: "FeatureCollection", features },
        featureCount: count,
        geometryType,
        ...(live ? { liveFiltered: live } : null),
        ...publishedFields,
        ...drawings(),
        ...readBy,
        ...tooLarge,
      });
      try {
        const text = written && await buildInlineText(conn, rows, compose, caps.bytes, bounds.interrupted);
        if (text) {
          written(text.json);
          return compose([], text.count);
        }
        return await buildInlineAnswer(conn, rows, compose, caps.bytes, bounds.interrupted);
      } catch (error) {
        if (!(error instanceof ApiError && error.code === "render_bytes_exceeded")) throw error;
        rememberOverLimit(answer);
        return null;
      }
    };
    /** Whether these features would fit in one answer. They are read for that
     * alone, which is why the outcome is remembered either way. */
    const fits = async (from: string): Promise<boolean> => {
      const answer = asked(from, false), known = knownOutcome(answer);
      if (known) return !known.over;
      if (!(await inline(from, false, () => {}))) return false;
      rememberFit(answer);
      return true;
    };
    // A template's layer has no tile road: it draws within the limits or
    // answers their refusal, and its copy tiles as any map does.
    const template = isTemplateDocumentId(layer.id);
    const tileable = layer.viz.type === "points" && !template;
    // What the layer is too large for is a builder's question, asked of the
    // layer as every filter leaves it: a type that cannot come from tiles
    // draws with all of them applied. So the bytes of an answer that came
    // without some of its filters say nothing here, and those of the features
    // that they leave are read instead.
    // A template's layer that is drawn says it as its copy will. Its refusal
    // names the copy, which is the way on there.
    const sized = async (bytes: "fit" | "over" | "unread" = "fit") => {
      if (opts.published) return null;
      const settled = subFor(layer.filters);
      const features = held > caps.features && liveFiltered ? (await summarize(settled)).held : held;
      const large = features > caps.features || bytes === "over" || (bytes === "unread" && !(await fits(settled)));
      return large ? { tooLargeFor: [...DRAWS_EVERY_FEATURE] } : null;
    };
    // Simple features over a limit switch to tiles — live filtering rides
    // the tiles. `overBytes` names the byte limit when the count fits.
    const tiles = async (overBytes?: number) => {
      const answer = await tiledRender(
        layer,
        filters,
        rawGeomCol,
        names,
        featureCount,
        geometryType,
        {
          liveFiltered,
          published: opts.published !== undefined,
          intervals,
          nested,
          tileAccess: opts.tileAccess,
          inputs: recordedInputs(conn),
          ...(overBytes === undefined ? null : { overBytes }),
        },
      );
      if (answer.ok) await opts.drawn?.(conn, "tiled", names);
      // Ready tiles were made from the very files this evaluation read.
      const drawn = answer.tiles?.state === "ready" ? drawings() : null;
      return { ...answer, ...drawn, ...await sized(liveFiltered ? "unread" : overBytes === undefined ? "fit" : "over") };
    };
    // A layer whose undelegated result cannot ship falls back to every
    // filter in SQL: correct results, settled on release, just not live.
    const applyEveryFilter = async () => {
      filters = layer.filters;
      liveFiltered = false;
      sub = subFor(filters);
      ({ featureCount, geometryType, held } = await summarize(sub));
    };
    if (featureCount > caps.features) {
      if (tileable) return await unreadable() ?? tiles();
      if (liveFiltered) await applyEveryFilter();
    }
    if (featureCount > caps.features) {
      // The cap error remains for what still cannot render: an over-cap
      // aggregation, the heatmap, which draws raw points by design, and
      // the O→D types, which apply to the standard rendering path only.
      return {
        ...errored(
          layer.id,
          "render_cap_exceeded",
          template && layer.viz.type === "points"
            ? templateRenderCapRefusal(featureCount, caps.features)
            : renderCapRefusal(
                { aggregated, od, vizType: layer.viz.type },
                featureCount,
                caps.features,
              ),
        ),
        ...(template ? null : await sized()),
      };
    }

    const unread = await unreadable();
    if (unread) return unread;
    tooLarge = await sized();
    const drawn = await inline();
    if (drawn) {
      await opts.drawn?.(conn, "inline", names);
      return drawn;
    }
    // Over the byte limit with the count within its cap, a layer takes
    // the road it takes over the cap.
    if (tileable) return tiles(caps.bytes);
    if (liveFiltered) {
      await applyEveryFilter();
      const settled = await inline();
      if (settled) {
        await opts.drawn?.(conn, "inline", names);
        return settled;
      }
    }
    return {
      ...errored(
        layer.id,
        "render_bytes_exceeded",
        template && layer.viz.type === "points"
          ? templateRenderBytesRefusal(caps.bytes)
          : renderBytesExceeded(caps.bytes).message,
      ),
      ...(template ? null : await sized(aggregated ? "fit" : "over")),
    };
  }, { signal, scope, again: true });
}
