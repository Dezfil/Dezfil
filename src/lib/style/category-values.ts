import type { DuckDBConnection } from "@duckdb/node-api";
import { cappedText, cappedValue } from "@/lib/query/value-ceiling";

/** The engine's types whose values have an order of their own that their
 * text does not have: 2 comes before 10, whatever the digits say. */
const ORDERED_BY_VALUE = /^(U?TINYINT|U?SMALLINT|U?INTEGER|U?BIGINT|U?HUGEINT|FLOAT|DOUBLE|DECIMAL|DATE|TIME|TIMESTAMP|INTERVAL)\b/i;

/**
 * The values a categorical color lists: the most frequent first. Values that
 * occur equally often stand by their names, without regard to capitals and
 * accents, or by size where they are numbers or times. So the same rows always give the
 * same list, and the same values fall into "other".
 */
export async function categoryValues(
  conn: DuckDBConnection,
  sub: string,
  col: string,
  limit: number,
): Promise<string[]> {
  const described = await conn.runAndReadAll(`DESCRIBE SELECT ${col} AS v FROM ${sub}`);
  const bySize = ORDERED_BY_VALUE.test(String(described.getRowObjects()[0]?.column_type ?? ""));
  const text = `${col}::VARCHAR`;
  const reader = await conn.runAndReadAll(
    `SELECT ${cappedText(text, "v")}, count(*) AS n FROM ${sub}
     WHERE ${col} IS NOT NULL
     GROUP BY ${text}
     ORDER BY n DESC, ${bySize ? `min(${col})` : `lower(strip_accents(${text}))`}, ${text}
     LIMIT ${limit}`,
  );
  return reader.getRowObjects().map((row) => cappedValue(row, "v"));
}
