import Database from "better-sqlite3";
import { readFile } from "node:fs/promises";
import { expect, it } from "vitest";
import { withConnection } from "@/lib/duckdb";
import { GEOCENTRIC } from "./crs-grids.mjs";

it("holds the geocentric systems of the engine's own database, of every authority", async () => {
  const [{ at }] = (await withConnection(async (conn) => conn.runAndReadAll("SELECT install_path AS at FROM duckdb_extensions() WHERE extension_name = 'spatial'"))).getRowObjects();
  const extension = await readFile(String(at)), systems: string[] = [], versions: string[] = [];
  // The database lies in the extension as a file of its own, whose head says
  // how long it is.
  for (let from = extension.indexOf("SQLite format 3\0"); from >= 0; from = extension.indexOf("SQLite format 3\0", from + 1)) {
    const page = extension.readUInt16BE(from + 16), pages = extension.readUInt32BE(from + 28);
    if (page < 512 || page & page - 1 || from + page * pages > extension.length) continue;
    const db = new Database(extension.subarray(from, from + page * pages));
    try {
      systems.push(...db.prepare("SELECT auth_name || ':' || code FROM geodetic_crs WHERE type NOT LIKE 'geographic %'").pluck().all() as string[]);
      versions.push(...db.prepare("SELECT versioned_auth_name FROM versioned_auth_name_mapping WHERE versioned_auth_name <> auth_name || '_' || version").pluck().all() as string[]);
    } finally { db.close(); }
  }
  expect([...GEOCENTRIC].sort()).toEqual(systems.sort());
  // An authority with a version is named by both, as in IAU_2015.
  expect(versions).toEqual([]);
});
