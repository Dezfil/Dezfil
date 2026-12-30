import path from "node:path";
import type { AccountScope } from "@/lib/auth/scope";
import { dataDir } from "@/lib/config";
import { isCanonicalEquivalent } from "@/lib/crs";
import { withConnection } from "@/lib/duckdb";
import { describedColumns } from "@/lib/ingest/parquet-system";
import { listReachableTables, type ReachedTable } from "@/lib/metadata/owned-tables";
import type { DataTable } from "@/lib/metadata/tables";
import { trackInflight } from "@/lib/query/inflight";
import { queryRetentionGeneration, registerQueryStore } from "@/lib/query/retained";
import { isTrustedOperationRefusal, withTrustedOperation } from "@/lib/trusted-operation";

/**
 * The box around a table's shapes, as west, south, east and north in degrees.
 *
 * Every table's file carries it: the engine writes the box of a geometry
 * column into the file's own description, so it is read without touching a
 * row. A table has none when it has no geometry, no shape that is anywhere,
 * or a file that says nothing of a box, and nothing is scanned for it then.
 * A table that crosses the date line has the box its numbers make, which
 * goes around the world.
 *
 * Tables are stored in degrees, longitude first. A result of a person's own
 * SQL may still hold other numbers: a box that names another system, or that
 * lies outside the degrees, is none.
 */
export type TableBox = [west: number, south: number, east: number, north: number];

/** What a transform may miss the edge of the world by. */
const ROUNDING = 1e-6;
/** The most boxes remembered; the one longest not asked for leaves first. */
const CAPACITY = 5_000;

/** By the file and its column. A change to a table is a new file, so what is
 * remembered of one is never out of date. */
const remembered = new Map<string, TableBox | null>();
registerQueryStore({ drain: async () => {}, busy: () => false, clear: () => remembered.clear() });

type Boxed = Pick<DataTable, "id" | "file" | "geometryColumn">;

function remember(key: string, box: TableBox | null): void {
  remembered.delete(key);
  remembered.set(key, box);
  if (remembered.size > CAPACITY) remembered.delete(remembered.keys().next().value!);
}

/** The box a column's description names, or null. A third or fourth
 * dimension stands between the corners' own numbers. */
export function boxOf(column: { bbox?: unknown; crs?: unknown } | undefined): TableBox | null {
  const { bbox, crs } = column ?? {};
  if (crs !== undefined) {
    const { authority, code } = Object(Object(crs).id) as Record<string, unknown>;
    if (!isCanonicalEquivalent(`GEOMETRY('${authority}:${code}')`)) return null;
  }
  if (!Array.isArray(bbox) || bbox.length < 4 || bbox.length % 2 || !bbox.every(Number.isFinite)) return null;
  const [west, south, east, north] = [bbox[0], bbox[1], bbox[bbox.length / 2], bbox[bbox.length / 2 + 1]] as TableBox;
  if (west > east || south > north) return null;
  if (west < -180 - ROUNDING || east > 180 + ROUNDING || south < -90 - ROUNDING || north > 90 + ROUNDING) return null;
  return [Math.max(west, -180), Math.max(south, -90), Math.min(east, 180), Math.min(north, 90)];
}

/** The boxes of these tables by their identity, without those that have
 * none. A file that cannot be read now has none now, and is asked again. */
export async function tableBoxes(tables: readonly Boxed[]): Promise<Map<string, TableBox>> {
  const boxes = new Map<string, TableBox>(), unread: { table: Boxed; file: string; key: string }[] = [];
  for (const table of tables) {
    if (!table.geometryColumn) continue;
    const file = path.join(dataDir(), table.file), key = JSON.stringify([file, table.geometryColumn]);
    const box = remembered.get(key);
    if (box === undefined) { unread.push({ table, file, key }); continue; }
    remember(key, box);
    if (box) boxes.set(table.id, box);
  }
  if (!unread.length) return boxes;
  const generation = queryRetentionGeneration();
  await withTrustedOperation({ kind: "interactive-read", name: "Table extents" }, () => trackInflight(withConnection(async (conn) => {
    for (const { table, file, key } of unread) {
      let box: TableBox | null;
      try {
        box = boxOf((await describedColumns(conn, file))[table.geometryColumn!]);
      } catch (error) {
        if (isTrustedOperationRefusal(error)) throw error;
        continue;
      }
      if (generation === queryRetentionGeneration()) remember(key, box);
      if (box) boxes.set(table.id, box);
    }
  })));
  return boxes;
}

/** Every table this account can open that has a box, with it. What somebody
 * can open they may already read whole; a table they cannot open is never
 * looked at. */
export async function reachableTableBoxes(scope: AccountScope): Promise<(ReachedTable & { box: TableBox })[]> {
  const reached = listReachableTables(scope);
  const boxes = await tableBoxes(reached.map(({ table }) => table));
  return reached.flatMap((one) => {
    const box = boxes.get(one.table.id);
    return box ? [{ ...one, box }] : [];
  });
}

/** The files whose box is remembered. */
export const rememberedBoxesForTests = (): string[] => [...remembered.keys()];
