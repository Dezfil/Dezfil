import type { DuckDBConnection, DuckDBListValue, DuckDBResult, DuckDBStructVector, DuckDBType, DuckDBVector } from "@duckdb/node-api";
import { EvaluationCancelled } from "@/lib/api/errors";
import { decodeGeoJSON, geojsonProjection } from "./budget-geojson";
import { quoteIdent } from "./budget-projection";
import { RenderBudget } from "./render-budget";
import { decodeRenderValue, renderValueProjection } from "./render-values";
import { jsonBytes, rowWeight, type ByteBudget } from "./result-budget";
import { streamWithin } from "@/lib/engine/remote";
import { setOwn } from "./set-own";

/** One feature as a layer answer carries it. */
export interface InlineFeature {
  type: "Feature";
  geometry: unknown;
  properties: Record<string, unknown>;
}

/** Where an inline answer's rows come from. */
export interface InlineRows {
  /** A FROM clause yielding the rows, e.g. `(<sql>) AS q`. */
  from: string;
  /** The quoted geometry column of `from`. Rows without one are not drawn. */
  geometry: string;
  /** The property columns in answer order. */
  properties: readonly string[];
  /** Whether each non-point feature carries its label anchor. Layer
   * renders do, by default; other answers pass `false`. */
  anchors?: boolean;
}

/**
 * One row while its feature is built. Each part is charged to the answer's
 * budget as it is read, before the value it measures is converted; the
 * feature's own members around them are the builder's to charge.
 */
export interface InlineRow {
  /** The feature's position in the answer, from zero. */
  readonly index: number;
  readonly budget: ByteBudget;
  /** The row's geometry as GeoJSON, charged. */
  geometry(): unknown;
  /** A non-point geometry's label anchor, not charged: whoever carries it
   * charges it. Undefined for a point, or without anchors. */
  anchor(): unknown;
  /** The value of property column `c`, by its position, charged. */
  value(c: number): unknown;
}

/** Builds one feature of an answer from its row. */
export type FeatureBuilder<F> = (row: InlineRow) => F;

/** The reserved property that carries a non-point feature's label anchor. */
export const ANCHOR = "__anchor";
/** `{"type":"Feature","geometry":…,"properties":…}` without its two values. */
const FEATURE_BYTES = jsonBytes({ type: "Feature", geometry: null, properties: null }) - 8;
/** `{"type":"Point","coordinates":[…,…]}` without its two numbers. */
const POINT_BYTES = jsonBytes({ type: "Point", coordinates: [0, 0] }) - 2;
/** A free budget for the label anchor, a single point charged once read. */
const UNCOUNTED: ByteBudget = { take() {} };

/**
 * A layer's feature: its geometry and the property columns, with the label
 * anchor of a non-point feature under the reserved name unless a column of
 * that name holds its place.
 */
export function layerFeature(rows: InlineRows): FeatureBuilder<InlineFeature> {
  const anchorAt = rows.properties.indexOf(ANCHOR);
  // What every feature spells alike, charged with one sum: its own members,
  // the braces and commas of its properties and their names.
  const frame = FEATURE_BYTES + 2 + Math.max(0, rows.properties.length - 1)
    + rows.properties.reduce((bytes, name) => bytes + jsonBytes(name) + 1, 0);
  return (row) => {
    const { budget } = row;
    budget.take(frame);
    const geometry = row.geometry();
    // Labels anchor non-point features on an interior point computed in
    // the engine; a client centroid lands outside concave shapes. A column
    // of the same name gives its place to the anchor.
    const anchor = row.anchor();
    const properties: Record<string, unknown> = {};
    for (let c = 0; c < rows.properties.length; c++) {
      const name = rows.properties[c];
      if (c === anchorAt && anchor !== undefined) {
        budget.take(jsonBytes(anchor));
        setOwn(properties, name, anchor);
      } else {
        setOwn(properties, name, row.value(c));
      }
    }
    if (anchor !== undefined && anchorAt < 0) {
      budget.take((rows.properties.length ? 1 : 0) + jsonBytes(ANCHOR) + 1 + jsonBytes(anchor));
      setOwn(properties, ANCHOR, anchor);
    }
    return { type: "Feature", geometry, properties };
  };
}

/** Whether the rows come in an order their SQL asked for: an ORDER BY of a
 * query, which a window's own, a string or a comment is not. SQL the engine
 * parses but cannot write out as a tree is taken at its words. */
async function ordered(conn: DuckDBConnection, from: string): Promise<boolean> {
  if (!/\border\s+(?:by|\/\*|--)/i.test(from)) return false;
  const reader = await conn.runAndReadAll(`SELECT starts_with(tree, '{"error":true') OR contains(tree, '"ORDER_MODIFIER"') AS ordered
    FROM (SELECT CAST(json_serialize_sql(?::VARCHAR) AS VARCHAR) AS tree)`, [`SELECT * FROM ${from}`]);
  return reader.getRowObjects()[0].ordered === true;
}

/** An answer's rows as a statement, the types of its property columns, and
 * the head of a query that reads them. Positional names keep generated
 * columns apart from any the layer's SQL returns, and the rows are evaluated
 * once, however often a projection reads them.
 *
 * The engine reads them on several threads and hands them on as each is done.
 * `place` is the expression of a row's position, from one, where the SQL
 * asked for an order: whoever reads the rows puts each at its place. Rows
 * nobody ordered have none and pay for none. */
export async function renderedRows(conn: DuckDBConnection, rows: InlineRows): Promise<{ types: DuckDBType[]; head: string; place: string | null }> {
  const place = await ordered(conn, rows.from) ? "__dezfil_render_place" : null;
  const source = `SELECT ${rows.geometry}${rows.properties.map(name => `, ${quoteIdent(name)}`).join("")}${place ? ", row_number() OVER ()" : ""}
    FROM ${rows.from} WHERE ${rows.geometry} IS NOT NULL`;
  const prepared = await conn.prepare(source);
  try {
    return { types: rows.properties.map((_, i) => prepared.columnType(i + 1)), place, head:
      `WITH __dezfil_render_rows(${Array.from({ length: 1 + rows.properties.length }, (_, i) => quoteIdent(renderColumn(i))).join(", ")}${place ? `, ${place}` : ""}) AS MATERIALIZED (${source})` };
  } finally { prepared.destroySync(); }
}

/**
 * Reads an answer's features while it is built, admitting every byte of
 * the eventual JSON against the budget before the value it measures is
 * converted. Rows stream from the engine one chunk at a time, so an answer
 * over the limit stops within the chunk that crosses it, and one oversized
 * value is refused while it is still native. Nothing is returned until
 * every feature is admitted. With `take`, at most that many features are
 * read, and `more` says whether the rows held another.
 */
async function readInlineFeatures<F>(
  conn: DuckDBConnection,
  rows: InlineRows,
  budget: RenderBudget,
  interrupted: () => boolean,
  feature: FeatureBuilder<F>,
  take: number,
): Promise<{ features: F[]; more: boolean }> {
  const { types, head, place } = await renderedRows(conn, rows);
  const values = types.map((type, i) => renderValueProjection(quoteIdent(renderColumn(i + 1)), type));
  const g = quoteIdent(renderColumn(0));
  const anchored = rows.anchors !== false
    ? `CASE WHEN ST_GeometryType(${g}) = 'POINT' THEN NULL ELSE ST_PointOnSurface(${g}) END`
    : "CAST(NULL AS GEOMETRY)";
  const query = `${head}
    SELECT ${point("__dezfil_render_shape")} AS __dezfil_render_point,
      CASE WHEN __dezfil_render_text IS NOT NULL AND NOT regexp_matches(__dezfil_render_text, ${RESPELLED})
        THEN struct_pack(bytes := strlen(__dezfil_render_text), text := __dezfil_render_text) END,
      ${geojsonProjection(`CASE WHEN regexp_matches(__dezfil_render_text, ${RESPELLED}) THEN __dezfil_render_text END`)},
      ${point("__dezfil_render_anchor")} AS __dezfil_render_anchor_point,
      ${geojsonProjection(`CASE WHEN ${plainPoint("__dezfil_render_anchor")} THEN NULL ELSE ST_AsGeoJSON(__dezfil_render_anchor) END`)}
      ${values.map(v => `, ${v.sql}`).join("")}${place ? `, ${place}` : ""}
    FROM (SELECT *,
        ${g} AS __dezfil_render_shape,
        CASE WHEN ${plainPoint(g)} THEN NULL ELSE regexp_replace(CAST(ST_AsGeoJSON(${g}) AS VARCHAR), '\\.0([,\\]])', '\\1', 'g') END AS __dezfil_render_text,
        ${anchored} AS __dezfil_render_anchor
      FROM __dezfil_render_rows${place && Number.isFinite(take) ? ` WHERE ${place} <= ${take + 1}` : ""})`;
  const features: F[] = [];
  let more = false, read = 0, result: DuckDBResult | undefined;
  try {
    result = await streamWithin(conn, query, { row: rowWeight(budget.limit), text: budget.limit });
    while (true) {
      if (interrupted()) throw new EvaluationCancelled();
      const chunk = await result.fetchChunk();
      if (interrupted()) throw new EvaluationCancelled();
      if (!chunk || chunk.rowCount === 0) break;
      const [points, plain, respelled, anchorPoints, anchors] = Array.from({ length: 5 }, (_, i) => chunk.getColumnVector(i));
      for (let r = 0; r < chunk.rowCount; r++) {
        const index = place ? Number(chunk.getColumnVector(values.length + 5).getItem(r)) - 1 : read;
        if (index >= take) {
          more = true;
          // In no order, the rows so far are as good as any.
          if (!place) return { features, more };
          continue;
        }
        budget.take(read++ ? 1 : 0);
        features[index] = feature({
          index,
          budget,
          geometry: () => readGeometry(points, plain, respelled, r, budget),
          anchor: () => (readGeometry(anchorPoints, null, anchors, r, UNCOUNTED) as { coordinates: unknown } | null)?.coordinates,
          value: (c) => decodeRenderValue(chunk.getColumnVector(c + 5), r, values[c], budget),
        });
      }
    }
    return { features, more };
  } catch (error) { conn.interrupt(); throw budget.refusal(error); } finally { result?.closeSync(); }
}

/** A GeoJSON text whose numbers the parser may spell differently: an
 * exponent, or a negative zero. Elsewhere the engine writes each double's
 * shortest exact digits, as JavaScript does, once a whole number's ".0" is
 * dropped, so the text's length is the parsed value's serialized length. */
export const RESPELLED = String.raw`'[0-9][eE]|-0[,\]]'`;

/** A two-dimensional, non-empty point with finite coordinates. Conditions
 * nest: the engine evaluates every operand of AND. */
export function plainPoint(g: string): string {
  return `CASE WHEN ${g} IS NOT NULL AND ST_GeometryType(${g}) = 'POINT' AND NOT ST_IsEmpty(${g}) AND NOT ST_HasZ(${g}) AND NOT ST_HasM(${g})
    THEN isfinite(ST_X(${g})) AND isfinite(ST_Y(${g})) ELSE false END`;
}

/** Such a point as its two coordinates, which are the numbers its GeoJSON
 * text parses to. */
function point(g: string): string {
  return `CASE WHEN ${plainPoint(g)} THEN [ST_X(${g}), ST_Y(${g})] END`;
}

/** One geometry, from its coordinates, its exact text or its decomposed
 * numbers, whichever the row carries; null without one. */
function readGeometry(points: DuckDBVector, plain: DuckDBVector | null, respelled: DuckDBVector, r: number, budget: ByteBudget): unknown {
  const coordinates = points.getItem(r) as DuckDBListValue | null;
  if (coordinates !== null) {
    const [x, y] = coordinates.items as [number, number];
    budget.take(POINT_BYTES + jsonBytes(x) + jsonBytes(y));
    return { type: "Point", coordinates: [x, y] };
  }
  const text = plain as DuckDBStructVector | null;
  if (text?.isItemValid(r)) {
    budget.take(Number(text.entryVectorAt(0).getItem(r)));
    return JSON.parse(text.entryVectorAt(1).getItem(r) as string);
  }
  return decodeGeoJSON(respelled, r, budget);
}

export function renderColumn(i: number): string {
  return `__dezfil_render_${i}`;
}

/** How an answer's features are built, when not as a layer's. */
export interface InlineShape<F> {
  /** Builds each feature; a layer's feature by default. */
  feature?: FeatureBuilder<F>;
  /** At most this many features; `compose` learns whether the rows held
   * more. Unlimited by default. */
  take?: number;
}

/**
 * Builds a complete inline answer under Bytes drawn per layer. `compose`
 * shapes the answer around its features, their count and whether `take`
 * left rows unread; its smallest envelope is admitted first, at a count of
 * zero, and the rest once the features are known, so the admitted total is
 * exactly the answer's serialized length.
 */
export async function buildInlineAnswer<T, F = InlineFeature>(
  conn: DuckDBConnection,
  rows: InlineRows,
  compose: (features: F[], count: number, more: boolean) => T,
  limit: number,
  interrupted: () => boolean = () => false,
  shape: InlineShape<F> = {},
): Promise<T> {
  const budget = new RenderBudget(limit);
  const envelope = Math.min(jsonBytes(compose([], 0, false)), jsonBytes(compose([], 0, true)));
  budget.take(envelope);
  const feature = shape.feature ?? (layerFeature(rows) as unknown as FeatureBuilder<F>);
  const { features, more } = await readInlineFeatures(conn, rows, budget, interrupted, feature, shape.take ?? Number.POSITIVE_INFINITY);
  budget.take(jsonBytes(compose([], features.length, more)) - envelope);
  return compose(features, features.length, more);
}
