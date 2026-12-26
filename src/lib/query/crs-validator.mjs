import { DuckDBScalarFunction, VARCHAR } from "@duckdb/node-api";
import { crsReferencesFile, typeReferencesFile } from "./crs-policy.mjs";

/** What the refusal of a definition carries, so that the server knows it. */
export const REJECTED = "__dezfil_projection_file_rejected__";
/** The check of a definition, and the one that looks at a geometry's type too.
 * A column that nobody named is named by the statement that is run. So a call
 * that is checked by its definitions alone keeps to the first one. */
export const CHECKED_CRS = "__dezfil_checked_crs", CHECKED_TRANSFORM = "__dezfil_checked_transform";

/** Install once on the hardened instance before lockdown. These pure identity
 * functions validate the exact value handed to the native projection parser,
 * and beside it the type of the geometry that brings its own system along.
 * They have no filesystem access and grant no exemption to the SQL guard. */
export function registerCrsValidator(conn) {
  for (const name of [CHECKED_CRS, CHECKED_TRANSFORM]) conn.registerScalarFunction(DuckDBScalarFunction.create({
    name, parameterTypes: name === CHECKED_TRANSFORM ? [VARCHAR, VARCHAR] : [VARCHAR], returnType: VARCHAR,
    mainFunction(info, input, output) {
      const values = input.getColumnVector(0), types = name === CHECKED_TRANSFORM ? input.getColumnVector(1) : null;
      for (let row = 0; row < input.rowCount; row++) {
        const value = values.getItem(row);
        if (typeof value === "string" && crsReferencesFile(value) || types && typeReferencesFile(String(types.getItem(row)))) { info.setError(REJECTED); return; }
        output.setItem(row, value);
      }
      output.flush();
    },
  }));
}
