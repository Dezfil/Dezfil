import type { DuckDBConnection } from "@duckdb/node-api";
import { createReadStream } from "node:fs";
import { open, readdir, stat } from "node:fs/promises";
import path from "node:path";
import { geopackageAnswer } from "./file-reader";
import { ident, lit } from "./sql";

/** A layer as the reader's metadata has it. */
export interface CountedLayer {
  name: string;
  datasetPath: string;
  readerLayer: string | null;
  /** The rows it gives, and the name of the geometry column. */
  counted: number;
  geometry: string | null;
}

/** What is missing of a layer that was read, in words for a person, or null
 * where it is whole. The reader stops at a damaged place, or leaves a geometry
 * out, and says nothing of it. `read` is the relation of what came. */
export async function missingOf(conn: DuckDBConnection, format: "shapefile" | "geopackage" | "kml", layer: CountedLayer, read: string): Promise<string | null> {
  const damaged = `it is damaged: rows of "${layer.name}" are missing`;
  if (format === "shapefile") return await shapefileIsWhole(layer.datasetPath) ? null : damaged;
  // A KML cut off anywhere is no KML to the reader.
  if (format === "kml") return null;
  const table = ident(layer.readerLayer!), geometry = layer.geometry === null ? "1" : ident(layer.geometry);
  const [came] = await rowsOf(conn, `SELECT count(*) AS rows, count(${geometry}) AS shapes FROM ${read}`);
  const rows = Number(came.rows), whole = layer.counted === rows;
  if (whole && Number(came.shapes) === rows) return null;
  const ask = async (question: string) => rowsOf(conn, `SELECT * FROM ${await geopackageAnswer(layer.datasetPath, question)}`);
  // Nothing of the file's own SQL is asked for: a view and a virtual table
  // have no page of their own.
  const [kind] = await ask(`SELECT type, rootpage FROM sqlite_master WHERE name = ${lit(layer.readerLayer!)} COLLATE NOCASE AND type IN ('table', 'view')`);
  if (kind?.type !== "table" || !Number(kind.rootpage)) {
    if (whole) return null;
    // A count the file stores proves nothing of a view. One the reader made
    // by counting has to be right.
    const [stored] = await ask(`SELECT feature_count FROM gpkg_ogr_contents WHERE table_name = ${lit(layer.readerLayer!)} COLLATE NOCASE`);
    return Number(stored?.feature_count ?? -1) >= 0 ? null : damaged;
  }
  // The table itself, and never further than one row past those that came.
  const held = `FROM ${table} NOT INDEXED LIMIT ${rows + 1}`;
  const [holds] = await ask(`SELECT count(*) AS n, count(shape) AS shapes FROM (SELECT ${geometry} AS shape ${held})`);
  if (Number(holds?.n ?? -1) !== rows) return damaged;
  const lost = Number(holds.shapes) - Number(came.shapes);
  if (lost <= 0) return null;
  // The number goes as text: the reader cuts one that is wider than the first.
  // A table that keeps no numbers of its own has no answer.
  const [first] = await rowsOf(conn, `SELECT min(CAST(f.row AS BIGINT)) AS n FROM ${await geopackageAnswer(layer.datasetPath, `SELECT CAST(_rowid_ AS TEXT) AS row, ${geometry} IS NOT NULL AS given ${held}`)} f
    POSITIONAL JOIN (SELECT ${geometry} AS shape FROM ${read}) r WHERE f.given = 1 AND r.shape IS NULL`)
    .catch((error: Error) => { if (error.message.startsWith("Binder Error")) return []; throw error; });
  const said = (n: number | bigint) => n.toLocaleString("en-US");
  return `${said(lost)} ${lost === 1 ? "geometry" : "geometries"} of "${layer.name}" cannot be read${first ? `, the first in row ${said(first.n as bigint)}` : ""}`;
}

async function rowsOf(conn: DuckDBConnection, sql: string): Promise<Record<string, unknown>[]> {
  return (await conn.runAndReadAll(sql)).getRowObjects();
}

/** Whether a Shapefile's parts reach as far as they say: every shape the index
 * names lies within the .shp, and the .dbf is long enough for its records.
 * Rows marked deleted are left out by the reader, so counts prove nothing. */
async function shapefileIsWhole(shp: string): Promise<boolean> {
  const folder = path.dirname(shp), stem = path.parse(shp).name;
  const part = new Map((await readdir(folder)).filter((name) => path.parse(name).name === stem).map((name) => [path.extname(name).toLowerCase(), path.join(folder, name)]));
  const index = part.get(".shx"), table = part.get(".dbf"), end = (await stat(shp)).size;
  let shapes = 0;
  if (index) {
    let rest = Buffer.alloc(0);
    for await (const chunk of createReadStream(index, { start: 100 }) as AsyncIterable<Buffer>) {
      const entries = Buffer.concat([rest, chunk]);
      let at = 0;
      for (; at + 8 <= entries.length; at += 8, shapes++) {
        const length = entries.readUInt32BE(at + 4);
        if (length && (entries.readUInt32BE(at) + 4 + length) * 2 > end) return false;
      }
      rest = entries.subarray(at);
    }
  }
  if (!table) return true;
  const file = await open(table, "r");
  try {
    const head = Buffer.alloc(12), { bytesRead } = await file.read(head, 0, 12, 0);
    if (bytesRead < 12) return false;
    return head.readUInt16LE(8) + Math.min(shapes, head.readUInt32LE(4)) * head.readUInt16LE(10) <= (await file.stat()).size;
  } finally {
    await file.close();
  }
}
