import { rethrowStorageFailure } from "@/lib/system/storage-errors";
import type { DatasetScope } from "@/lib/query/access";
import { limits } from "@/lib/limits";
import { ApiError } from "@/lib/api/errors";
import { namedSql } from "@/lib/query/named-sql";
import { boundedEvaluation, isOutOfMemory } from "@/lib/query/bounded";
import { filteredSql } from "@/lib/query/compile";
import { geojsonColumns } from "@/lib/export/geojson-columns";
import type { LayerFilter } from "@/lib/viz";
import { serverAdvice } from "@/lib/settings/remedy";

/**
 * Stage one of a tile build: stream the layer's effective simple-features
 * result — SQL refined by filters, the same compilation rule as everywhere
 * else — to newline-delimited GeoJSON that tippecanoe consumes streaming.
 * The write happens on the hardened instance, whose fence allows exactly one
 * writable directory (the tile scratch), so this trusted COPY wrapper cannot
 * be steered anywhere else; the user SQL inside it still passes the
 * read-only guard first.
 *
 * The batch lane keeps its own documented bound: the export rides the shared
 * boundary with the tile-build budget and error, not the interactive query
 * timeout.
 */

function ident(s: string): string {
  return `"${s.replace(/"/g, '""')}"`;
}

/** The column that numbers the places, named unlike any the layer has. */
function numberColumn(taken: string[]): string {
  const names = new Set(taken.map((name) => name.toLowerCase()));
  let name = "place_number";
  while (names.has(name)) name += "_";
  return name;
}

export interface ExportInput {
  sql: string;
  filters: LayerFilter[];
  /** Geometry column of the layer's own result (from inspection). */
  geometryColumn: string;
  /** Non-geometry columns the export carries — the effective published
   * field set. Tippecanoe bakes every input property into the archive, so
   * the projection happens here, at the SELECT. */
  columns: string[];
}

/** Export to `outFile` (inside the scratch directory) and return the number
 * of features written. NULL geometries are dropped, matching the inline
 * render path. Every feature gets a running number as its id, which its parts
 * keep in every tile they are cut into, so the map can tell that they are one
 * place. It is no property: the layer's fields stay the ones listed. */
export async function exportGeoJsonSeq(
  scope: DatasetScope,
  input: ExportInput,
  outFile: string,
  signal?: AbortSignal,
): Promise<number> {
  try { return await writeRows(scope, input, outFile, signal); }
  catch (error) {
    // What stopped it is the reason, whatever the stopped work said of it.
    signal?.throwIfAborted();
    throw error;
  }
}

function writeRows(scope: DatasetScope, input: ExportInput, outFile: string, signal?: AbortSignal): Promise<number> {
  return boundedEvaluation(
    async (conn) => {
      const compiledSql = await namedSql(conn, input.sql);

      const source = filteredSql(compiledSql, input.filters);
      const geom = ident(input.geometryColumn);
      const target = outFile.replace(/'/g, "''");
      const number = numberColumn([...input.columns, input.geometryColumn]);
      try {
        const properties = await geojsonColumns(conn, `(${source}) AS q`, [...input.columns, input.geometryColumn]);
        const selectList = `row_number() OVER () AS ${ident(number)}, ${properties}`;
        const reader = await conn.runAndReadAll(
          `COPY (SELECT ${selectList} FROM (${source}) AS q WHERE ${geom} IS NOT NULL)
           TO '${target}' WITH (FORMAT gdal, DRIVER 'GeoJSONSeq', LAYER_CREATION_OPTIONS ('ID_FIELD=${number}'))`,
        );
        const row = reader.getRowObjects()[0] as Record<string, unknown>;
        return Number(Object.values(row ?? {})[0] ?? 0);
      } catch (error) {
        rethrowStorageFailure(error);
        if (error instanceof ApiError) throw error;
        if (isOutOfMemory(error)) throw error;
        const message =
          error instanceof Error ? error.message : "The export could not run.";
        throw new ApiError("sql_error", message, 400);
      }
    },
    {
      scope, signal, stopEnds: true,
      budgetMs: limits.tileBuildTimeoutMs,
      timeoutError: () =>
        new ApiError(
          "tile_build_timeout",
          `Exporting the layer's result exceeded the ${Math.round(
            limits.tileBuildTimeoutMs / 1000,
          )}s tile-build timeout. Narrow the layer, or ${serverAdvice("raise DEZFIL_TILE_BUILD_TIMEOUT_S")}.`,
          422,
        ),
    },
  );
}
