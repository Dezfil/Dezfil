import type { DuckDBConnection } from "@duckdb/node-api";
import { currentTrustedOperation } from "@/lib/trusted-operation";
import type { KmlCount } from "./kml-count";
import { describedColumns } from "./parquet-system";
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
 * rows without a shape have been told of before, and `why` is why any are
 * empty. Where the file names no
 * coordinate system and none of its shapes lies on the earth, the system it
 * was taken for is not the one it is in. */
export async function unseenIn(conn: DuckDBConnection, artifact: string, column: string, unnamed: boolean, said = 0, why = ""): Promise<{ missing: string[]; misplaced: boolean }> {
  const from = `read_parquet(${lit(artifact)})`;
  const [kept] = (await conn.runAndReadAll(`DESCRIBE SELECT ${ident(column)} FROM ${from}`)).getRowObjects();
  // A column without one shape is none of geometries once it is written.
  const found = String(kept.column_type).startsWith("GEOMETRY") ? await shapesOf(conn, from, column) : await rowsOf(conn, from);
  const { rows, shapes, empty, off } = found, without = rows - shapes, misplaced = unnamed && allOff(found);
  return {
    misplaced,
    missing: [
      ...(without > said ? [shapes ? `${count(without)} of ${several(rows, "row")} ${without === 1 ? "has" : "have"} no geometry` : `none of its ${several(rows, "row")} has a geometry`] : []),
      ...(empty ? [`${several(empty, "geometry", "geometries")} ${empty === 1 ? "is" : "are"} empty${why}`] : []),
      ...(misplaced ? ["its coordinates are not longitude and latitude, and it names no coordinate system: click WGS84 assumed on the dataset's page and choose its projection"]
        : off ? [`${several(off, "geometry lies", "geometries lie")} outside the world, beyond longitude 180 or latitude 90`] : []),
    ],
  };
}
async function rowsOf(conn: DuckDBConnection, from: string): Promise<Shapes> {
  const [{ n }] = (await conn.runAndReadAll(`SELECT count(*) AS n FROM ${from}`)).getRowObjects();
  return { rows: Number(n), shapes: 0, empty: 0, off: 0 };
}

/** What a KML held beside the `rows` that came of it, in words for a person. */
export function lackingOfKml({ placemarks, unread }: KmlCount, rows: number): string[] {
  const lost = placemarks - rows;
  return [
    ...(lost > 0 ? [`${count(lost)} of ${several(placemarks, "placemark")} ${lost === 1 ? "has no shape Dezfil reads and is" : "have no shape Dezfil reads and are"} left out`] : []),
    ...(unread.length ? [`its ${unread.join(" and ")} ${unread.length > 1 ? "are" : "is"} left out: only names, descriptions and shapes are read`] : []),
  ];
}

/** The objects of a TopoJSON that are named one by one. */
const NAMED = 5;
/** What a TopoJSON held beside the `rows` that came of it. The reader takes
 * the first collection among its objects, or the objects that are none
 * together, and leaves a shape without a geometry out. */
export async function lackingOfTopology(conn: DuckDBConnection, file: string, rows: number): Promise<{ missing: string[]; skipped: { layer: string; reason: string }[]; heights: boolean }> {
  let objects: { key: string; collection: boolean; holds: number; heights: boolean }[];
  try {
    // A position with a height has a number in the third place, and several
    // positions a list.
    objects = (await conn.runAndReadAll(`SELECT o.key, o.value->>'$.type' = 'GeometryCollection' AS collection, json_array_length(o.value, '$.geometries') AS holds,
      coalesce(json_array_length(f.content, '$.arcs[0][0]') > 2, false) OR len(list_filter(json_type(o.value, '$.geometries[*].coordinates[2]'), t -> t IN ('DOUBLE', 'BIGINT', 'UBIGINT'))) > 0 AS heights
      FROM read_text(${lit(file)}) f, json_each(f.content, '$.objects') o ORDER BY o.id`)).getRowObjects()
      .map(({ key, collection, holds, heights }) => ({ key: String(key), collection: collection === true, holds: Number(holds ?? 0), heights: heights === true }));
  } catch {
    currentTrustedOperation()?.assertCanCommit();
    return { missing: ["whether all of its objects came could not be checked"], skipped: [], heights: false };
  }
  const first = objects.find(({ collection }) => collection), others = first ? objects.filter((one) => one !== first) : [];
  const held = first ? first.holds : objects.length, lost = held - rows, more = others.length - NAMED;
  return {
    heights: (first ? [first] : objects).some(({ heights }) => heights),
    missing: lost > 0 ? [`${count(lost)} of its ${several(held, "shape")} ${lost === 1 ? "has no geometry Dezfil reads and is" : "have no geometry Dezfil reads and are"} left out`] : [],
    skipped: [...others.slice(0, NAMED).map(({ key }) => key), ...(more > 0 ? [`${count(more)} more`] : [])]
      .map((layer) => ({ layer, reason: "of a TopoJSON's objects the first is imported: save this one in a file of its own" })),
  };
}

/** A geometry column of a GeoParquet file in a writing that the engine takes for
 * numbers in lists, in words for a person. */
export async function lackingOfParquet(conn: DuckDBConnection, file: string): Promise<string[]> {
  const other = Object.entries(await describedColumns(conn, file)).find(([, column]) => typeof column?.encoding === "string" && column.encoding.toUpperCase() !== "WKB");
  return other ? [`its geometry is written as "${String(other[1]!.encoding).slice(0, 40)}", which Dezfil does not read: save it with the encoding WKB`] : [];
}
