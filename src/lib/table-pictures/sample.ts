import path from "node:path";
import { ApiError } from "@/lib/api/errors";
import { dataDir } from "@/lib/config";
import { withConnection } from "@/lib/duckdb";
import type { DataTable } from "@/lib/metadata/tables";
import { artifactRelation } from "@/lib/query/artifact-relation";
import { quoteIdent } from "@/lib/query/budget-projection";
import { trackInflight } from "@/lib/query/inflight";
import { buildInlineAnswer, type FeatureBuilder } from "@/lib/query/render-features";
import { jsonBytes } from "@/lib/query/result-budget";
import { admitTrustedOperation } from "@/lib/trusted-operation";
import type { TableShapes } from "./drawing";
import { TABLE_PICTURE_FRAME } from "./shape";

/** How many shapes a picture draws at most, then how many when those are too
 * large together to be handed to a page. */
export const SHAPES_DRAWN = [5_000, 1_000, 200] as const;
/** What the shapes handed to a page may weigh. */
const SHAPES_BYTES = 4_000_000;
const EMPTY_FEATURE = jsonBytes({ type: "Feature", geometry: null, properties: {} }) - 4;
type Shape = TableShapes["features"][number];
const feature: FeatureBuilder<Shape> = (row) => {
  row.budget.take(EMPTY_FEATURE);
  return { type: "Feature", geometry: row.geometry(), properties: {} };
};

/** The shapes to draw of a table: all of them, or a share taken evenly from
 * the whole table and not from its first rows, which lie in one corner of a
 * file that is in order. Each is drawn as fine as the picture shows, half of
 * one of its pixels. A shape the engine cannot simplify stays as it is. */
function shapesSql(from: string, geometry: string, count: number): string {
  const { width, height } = TABLE_PICTURE_FRAME;
  return `(SELECT coalesce(TRY(ST_SimplifyPreserveTopology(shape, fine)), shape) AS shape FROM (
    SELECT shape, greatest(
      (max(ST_XMax(shape)) OVER () - min(ST_XMin(shape)) OVER ()) / ${2 * width},
      (max(ST_YMax(shape)) OVER () - min(ST_YMin(shape)) OVER ()) / ${2 * height}) AS fine
    FROM (SELECT shape FROM (SELECT ${geometry} AS shape FROM ${from} WHERE ${geometry} IS NOT NULL AND NOT ST_IsEmpty(${geometry})) AS found
      USING SAMPLE reservoir(${count} ROWS) REPEATABLE (1)) AS taken) AS measured) AS drawn`;
}

/** What a picture draws of this table now, or null when there is nothing. It
 * answers when the engine has stopped, also when its time is over or it is cut
 * off: until then the table is still read, and no other picture is begun. */
export async function tableShapes(table: Pick<DataTable, "file" | "geometryColumn">, signal?: AbortSignal): Promise<TableShapes | null> {
  const { geometryColumn } = table;
  if (!geometryColumn) return null;
  const operation = admitTrustedOperation({ kind: "interactive-read", name: "Table picture", signal });
  try {
    return await operation.run(() => trackInflight(withConnection(async (conn) => {
      const { from } = await artifactRelation(conn, path.join(dataDir(), table.file), geometryColumn);
      for (const count of SHAPES_DRAWN) {
        try {
          return await buildInlineAnswer(conn,
            { from: shapesSql(from, quoteIdent(geometryColumn), count), geometry: "shape", properties: [], anchors: false },
            (features: Shape[]): TableShapes | null => (features.length ? { type: "FeatureCollection", features } : null),
            SHAPES_BYTES,
            () => { operation.assertCanCommit(); return false; },
            { feature });
        } catch (error) {
          if (!(error instanceof ApiError && error.code === "render_bytes_exceeded") || count === SHAPES_DRAWN[SHAPES_DRAWN.length - 1]) throw error;
        }
      }
      return null;
    })));
  } finally { await operation.drained; }
}
