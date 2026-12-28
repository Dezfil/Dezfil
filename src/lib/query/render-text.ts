import { DuckDBTypeId, type DuckDBConnection, type DuckDBResult, type DuckDBType } from "@duckdb/node-api";
import { EvaluationCancelled } from "@/lib/api/errors";
import { quoteIdent } from "./budget-projection";
import { RenderBudget } from "./render-budget";
import { ANCHOR, plainPoint, renderedRows, RESPELLED, renderColumn, type InlineRows } from "./render-features";
import { jsonBytes, rowWeight } from "./result-budget";
import { streamWithin } from "@/lib/engine/remote";

/**
 * A layer's inline answer as the JSON text it goes out as, written by the
 * engine a feature at a time, so no value becomes an object here only to be
 * written out again. The text is what `buildInlineAnswer`'s answer serializes
 * to, byte for byte but for the letter case of an escape, so both are held to
 * the same limit alike.
 *
 * It is written only where the engine's own spelling of a value is known to
 * be JavaScript's. A column of another type, or a single row with a value
 * outside that (a number with an exponent, an integer past 2^53, a point
 * with a height), leaves the whole answer to `buildInlineAnswer`.
 */

/** One value's text, never null, and whether this row's value is spelled the
 * same on both sides; null when it is for every value of the type. */
interface ValueText { text: string; plain: string | null }

/** A double. The engine writes an exponent below 0.0001 and from 1e16,
 * JavaScript below 0.000001 and from 1e21; between them both write the same
 * shortest digits, but for the ".0" of a whole number. */
function doubleText(x: string): ValueText {
  return {
    text: `CASE WHEN ${x} = trunc(${x}) THEN CAST(TRY_CAST(${x} AS BIGINT) AS VARCHAR) ELSE CAST(${x} AS VARCHAR) END`,
    plain: `(${x} = 0 OR abs(${x}) BETWEEN 0.0001 AND 1e15)`,
  };
}

function valueText(expression: string, type: DuckDBType): ValueText | null {
  const orNull = ({ text, plain }: ValueText): ValueText =>
    ({ text: `coalesce(${text}, 'null')`, plain: plain && `coalesce(${plain}, true)` });
  switch (type.typeId) {
    case DuckDBTypeId.BOOLEAN:
    case DuckDBTypeId.TINYINT:
    case DuckDBTypeId.SMALLINT:
    case DuckDBTypeId.INTEGER:
    case DuckDBTypeId.UTINYINT:
    case DuckDBTypeId.USMALLINT:
    case DuckDBTypeId.UINTEGER:
      return orNull({ text: `CAST(${expression} AS VARCHAR)`, plain: null });
    case DuckDBTypeId.BIGINT:
    case DuckDBTypeId.UBIGINT:
    case DuckDBTypeId.HUGEINT:
    case DuckDBTypeId.UHUGEINT:
      return orNull({ text: `CAST(${expression} AS VARCHAR)`, plain: `(${expression} <= ${Number.MAX_SAFE_INTEGER} AND ${expression} >= ${type.typeId === DuckDBTypeId.BIGINT || type.typeId === DuckDBTypeId.HUGEINT ? Number.MIN_SAFE_INTEGER : 0})` });
    case DuckDBTypeId.FLOAT:
    case DuckDBTypeId.DOUBLE:
      return orNull(doubleText(`CAST(${expression} AS DOUBLE)`));
    case DuckDBTypeId.VARCHAR:
      return type.alias ? null : orNull({ text: `CAST(to_json(${expression}) AS VARCHAR)`, plain: null });
    case DuckDBTypeId.ENUM:
      return orNull({ text: `CAST(to_json(CAST(${expression} AS VARCHAR)) AS VARCHAR)`, plain: null });
    case DuckDBTypeId.DATE:
    case DuckDBTypeId.TIME:
    case DuckDBTypeId.TIMESTAMP:
    case DuckDBTypeId.TIMESTAMP_S:
    case DuckDBTypeId.TIMESTAMP_MS:
    case DuckDBTypeId.TIMESTAMP_NS:
    case DuckDBTypeId.TIMESTAMP_TZ:
    case DuckDBTypeId.TIMESTAMP_TZ_NS:
    case DuckDBTypeId.UUID:
      return type.alias ? null : orNull({ text: `CAST(to_json(${expression}) AS VARCHAR)`, plain: null });
    default:
      return null;
  }
}

const literal = (text: string) => `'${text.replaceAll("'", "''")}'`;

/**
 * The complete answer as JSON, with its feature count, or null when it is
 * not the engine's to write. Refuses, as `buildInlineAnswer` does, the
 * feature that crosses the limit before its text leaves the engine.
 */
export async function buildInlineText(
  conn: DuckDBConnection,
  rows: InlineRows,
  compose: (features: never[], count: number) => unknown,
  limit: number,
  interrupted: () => boolean = () => false,
): Promise<{ json: Buffer<ArrayBuffer>; count: number } | null> {
  const names = rows.properties;
  if (names.includes(ANCHOR) || new Set(names).size !== names.length) return null;
  const { types, head, place } = await renderedRows(conn, rows);
  const values = names.map((_, i) => valueText(quoteIdent(renderColumn(i + 1)), types[i]));
  if (values.some((value) => value === null)) return null;

  const g = quoteIdent(renderColumn(0)), shape = "__dezfil_render_text", anchor = "__dezfil_render_anchor";
  const pair = (point: string) => {
    const [x, y] = [doubleText(`ST_X(${point})`), doubleText(`ST_Y(${point})`)];
    return { text: `concat('[', ${x.text}, ',', ${y.text}, ']')`, plain: `${x.plain} AND ${y.plain}` };
  };
  const [at, label] = [pair(g), pair(anchor)];
  const properties = names.flatMap((name, i) => [literal(`${i ? "," : ""}${JSON.stringify(name)}:`), values[i]!.text]);
  const plain = values.flatMap((value) => value!.plain ?? []);
  const query = `${head}
    SELECT plain, strlen(text) AS bytes, text${place ? `, ${place}` : ""} FROM (
      SELECT CASE WHEN ${shape} IS NULL THEN ${at.plain}
          WHEN ${plainPoint(anchor)} AND NOT regexp_matches(${shape}, ${RESPELLED}) THEN ${label.plain} ELSE false END
          ${plain.map((test) => `AND ${test}`).join(" ")} AS plain,
        concat('{"type":"Feature","geometry":',
          CASE WHEN ${shape} IS NULL THEN concat('{"type":"Point","coordinates":', ${at.text}, '}') ELSE ${shape} END,
          ',"properties":{', ${[...properties, `CASE WHEN ${shape} IS NULL THEN '' ELSE concat(${literal(`${names.length ? "," : ""}${JSON.stringify(ANCHOR)}:`)}, ${label.text}) END`].join(", ")}, '}}') AS text${place ? `, ${place}` : ""}
      FROM (SELECT *,
          CASE WHEN ${plainPoint(g)} THEN NULL ELSE coalesce(regexp_replace(CAST(ST_AsGeoJSON(${g}) AS VARCHAR), '\\.0([,\\]])', '\\1', 'g'), '') END AS ${shape},
          CASE WHEN ST_GeometryType(${g}) = 'POINT' THEN NULL ELSE ST_PointOnSurface(${g}) END AS ${anchor}
        FROM __dezfil_render_rows))`;

  const budget = new RenderBudget(limit);
  const envelope = jsonBytes(compose([], 0));
  budget.take(envelope);
  const features: string[] = [];
  let read = 0, result: DuckDBResult | undefined;
  try {
    result = await streamWithin(conn, query, { row: rowWeight(budget.limit), text: budget.limit });
    while (true) {
      if (interrupted()) throw new EvaluationCancelled();
      const chunk = await result.fetchChunk();
      if (interrupted()) throw new EvaluationCancelled();
      if (!chunk || chunk.rowCount === 0) break;
      const [same, bytes, text] = Array.from({ length: 3 }, (_, i) => chunk.getColumnVector(i));
      const places = place ? chunk.getColumnVector(3) : null;
      for (let r = 0; r < chunk.rowCount; r++) {
        if (same.getItem(r) !== true) { conn.interrupt(); return null; }
        budget.take(Number(bytes.getItem(r)) + (read ? 1 : 0));
        features[places ? Number(places.getItem(r)) - 1 : read] = text.getItem(r) as string;
        read += 1;
      }
    }
  } catch (error) { conn.interrupt(); throw budget.refusal(error); } finally { result?.closeSync(); }
  const around = JSON.stringify(compose([], features.length));
  budget.take(Buffer.byteLength(around) - envelope);
  const gap = around.indexOf('"features":[]') + '"features":['.length;
  return { json: Buffer.from(around.slice(0, gap) + features.join(",") + around.slice(gap)), count: features.length };
}
