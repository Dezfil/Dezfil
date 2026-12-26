import type { DuckDBConnection } from "@duckdb/node-api";
import { ident, lit } from "./sql";

const count = (n: number) => n.toLocaleString("en-US");
/** A number of things, by the name of one and of several. */
export const several = (n: number, one: string, many = `${one}s`) => `${count(n)} ${n === 1 ? one : many}`;

/** Whether a shape lies where no map has a place for it. Longitudes may go
 * once more around the world, as grids from 0 to 360 and shapes over its edge
 * do, and a pole may be missed by a rounding. */
const offEarth = (geometry: string) => `NOT coalesce(ST_XMin(${geometry}) >= -360.001 AND ST_XMax(${geometry}) <= 360.001 AND ST_YMin(${geometry}) >= -90.001 AND ST_YMax(${geometry}) <= 90.001, true)`;

interface Shapes { rows: number; shapes: number; empty: number; off: number }
async function shapesOf(conn: DuckDBConnection, from: string, column: string): Promise<Shapes> {
  const [row] = (await conn.runAndReadAll(`SELECT count(*) AS rows, count(g) AS shapes, count(*) FILTER (WHERE ST_IsEmpty(g)) AS empty, count(*) FILTER (WHERE ${offEarth("g")}) AS off FROM (SELECT ${ident(column)} AS g FROM ${from})`)).getRowObjects();
  return { rows: Number(row.rows), shapes: Number(row.shapes), empty: Number(row.empty), off: Number(row.off) };
}
/** Numbers that are no longitude and latitude in any of the shapes. */
const allOff = ({ shapes, empty, off }: Shapes) => off > 0 && off === shapes - empty;

/** Whether a relation has shapes, and none of them lies on the earth. */
export async function noneOnEarth(conn: DuckDBConnection, from: string, column: string): Promise<boolean> {
  return allOff(await shapesOf(conn, from, column));
}

/** What a stored dataset does not show on a map, in words for a person: rows
 * without a shape, and shapes with nothing in them or off the earth. `said`
 * rows without a shape have been told of before. Where the file names no
 * coordinate system and none of its shapes lies on the earth, the system it
 * was taken for is not the one it is in. */
export async function unseenIn(conn: DuckDBConnection, artifact: string, column: string, unnamed: boolean, said = 0): Promise<{ missing: string[]; misplaced: boolean }> {
  const from = `read_parquet(${lit(artifact)})`;
  const [kept] = (await conn.runAndReadAll(`DESCRIBE SELECT ${ident(column)} FROM ${from}`)).getRowObjects();
  // A column without one shape is none of geometries once it is written.
  const found = String(kept.column_type).startsWith("GEOMETRY") ? await shapesOf(conn, from, column) : await rowsOf(conn, from);
  const { rows, shapes, empty, off } = found, without = rows - shapes, misplaced = unnamed && allOff(found);
  return {
    misplaced,
    missing: [
      ...(without > said ? [shapes ? `${count(without)} of ${several(rows, "row")} ${without === 1 ? "has" : "have"} no geometry` : `none of its ${several(rows, "row")} has a geometry`] : []),
      ...(empty ? [`${several(empty, "geometry", "geometries")} ${empty === 1 ? "is" : "are"} empty`] : []),
      ...(misplaced ? ["its coordinates are not longitude and latitude, and it names no coordinate system: click WGS84 assumed on the dataset's page and choose its projection"]
        : off ? [`${several(off, "geometry lies", "geometries lie")} outside the world, beyond longitude 180 or latitude 90`] : []),
    ],
  };
}
async function rowsOf(conn: DuckDBConnection, from: string): Promise<Shapes> {
  const [{ n }] = (await conn.runAndReadAll(`SELECT count(*) AS n FROM ${from}`)).getRowObjects();
  return { rows: Number(n), shapes: 0, empty: 0, off: 0 };
}
