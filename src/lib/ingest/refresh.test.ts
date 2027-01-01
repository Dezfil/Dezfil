import { testAccountScope } from "@/lib/test-support/accounts";
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtemp, readFile, rm, writeFile, access, readdir } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { closeMetadataDb, metadataDb } from "@/lib/metadata/db";
import { getTableByName, insertTable } from "@/lib/metadata/tables";
import { removeTable } from "@/lib/table-service";
import { getTileRecord, upsertTileRecord } from "@/lib/metadata/tiles";
import { dataDir } from "@/lib/config";
import { resetQueryInstance, connectQueryInstance, withConnection } from "@/lib/duckdb";
import { boundedEvaluation } from "@/lib/query/bounded";
import { ApiError } from "@/lib/api/errors";
import { registerTableViews } from "@/lib/query/views";
import { ingestFile } from "./ingest";
import { importFromUrl } from "./remote";

/** Single-table imports, unwrapped (made the answer a result set). */
const importOne = async (url: string, name?: string) =>
  (await importFromUrl(testAccountScope(), url, name)).tables[0];
import { refreshTable, invalidateTilesForTable } from "./refresh";
import { resetRefreshFences } from "./fence";
import { retirementsSettled } from "./retire";
import { seedTileEvidence } from "@/lib/test-support/tile-evidence";

let dir: string;
let server: Server;
let base: string;
let rows = 2;
let bodyOverride: string | Buffer | null = null;
let failNext = false;
let onRequest: (() => void) | null = null;

beforeEach(async () => {
  dir = await mkdtemp(path.join(process.cwd(), ".tmp-test-"));
  process.env.DEZFIL_DATA_DIR = path.join(dir, "data");
  // The egress policy blocks loopback by default; this suite's fixture
  // server lives there, so it opts in the way an administrator would.
  process.env.DEZFIL_EGRESS_ALLOWLIST = "127.0.0.1";
  closeMetadataDb();
  resetRefreshFences();
  resetQueryInstance();
  rows = 2;
  bodyOverride = null;
  failNext = false;
  onRequest = null;

  server = createServer((_req, res) => {
    onRequest?.();
    if (failNext) {
      res.writeHead(500);
      res.end("down");
      return;
    }
    const body =
      bodyOverride ??
      "name,lat,lon\n" +
      Array.from({ length: rows }, (_, i) => `p${i},52.${i},13.${i}`).join(
        "\n",
      ) +
      "\n";
    res.writeHead(200, { "content-type": "text/csv" });
    res.end(body);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterEach(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
  closeMetadataDb();
  delete process.env.DEZFIL_DATA_DIR;
  delete process.env.DEZFIL_EGRESS_ALLOWLIST;
  await rm(dir, { recursive: true, force: true });
});

/** One evaluation through the real door: registration, then the count. */
async function evalCount(name: string): Promise<number> {
  return boundedEvaluation(async (conn) => {
    const reader = await conn.runAndReadAll(
      `SELECT count(*) AS n FROM "${name.replace(/"/g, '""')}"`,
    );
    return Number((reader.getRowObjectsJson()[0] as { n: unknown }).n);
  }, { scope: testAccountScope() });
}

async function evaluationFailure(evaluation: Promise<unknown>) {
  const error = await evaluation.then(() => null, (error: unknown) => error);
  expect(error).toBeInstanceOf(ApiError);
  const failure = error as ApiError;
  return { code: failure.code, status: failure.status, message: failure.message, extra: failure.extra };
}

/** Register a map + layer whose SQL references the table, plus a tile record
 * and the evidence a build of it records: the identity of the account's
 * dataset the reference binds, when there is one. Dependence follows that
 * identity, never the text. */
function seedDependentLayer(table: string, layerId: string): void {
  const db = metadataDb();
  const scope = testAccountScope(db);
  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO maps (id, name, created_at, updated_at, owner_id) VALUES (?, 'm', ?, ?, ?)`,
  ).run(`map-${layerId}`, now, now, scope.accountId);
  db.prepare(
    `INSERT INTO layers (id, map_id, name, sql, style, ordinal, created_at, updated_at)
     VALUES (?, ?, 'l', ?, '{}', 0, ?, ?)`,
  ).run(layerId, `map-${layerId}`, `SELECT * FROM ${table}`, now, now);
  upsertTileRecord({
    layerId,
    state: "ready",
    fingerprint: "f1",
    error: null,
    featureCount: 10,
    builtAt: now,
  });
  const bound = db.prepare("SELECT id, file FROM data_tables WHERE owner_id = ? AND lower(name) = lower(?)")
    .get(scope.accountId, table.replace(/"/g, "")) as { id: string; file: string } | undefined;
  seedTileEvidence(layerId, "f1", now, { catalogue: false, datasets: bound ? [bound] : [] });
}

/** A registered dataset with no artifact behind it: an identity to depend on. */
function seedDataset(name: string): void {
  insertTable(testAccountScope(), {
    id: `table-${name}`, name, sourceFilename: `${name}.csv`, file: `tables/${name}.parquet`, format: "csv",
    geometryColumn: null, geometryType: null, crsAssumed: false, headerSuspect: false, rowCount: 0,
    source: "upload", sourceParams: null, createdAt: new Date().toISOString(), importedAt: new Date().toISOString(),
  });
}

describe("refreshTable", () => {
  it("re-runs the stored URL import and swaps data atomically", async () => {
    const url = `${base}/points.csv`;
    const before = await importOne(url);
    expect(before.rowCount).toBe(2);
    const oldArtifact = path.join(dataDir(), before.file);

    rows = 5;
    const after = await refreshTable(testAccountScope(), before.name);
    expect(after.rowCount).toBe(5);
    expect(after.file).not.toBe(before.file);
    expect(after.sourceParams).toMatchObject({ url });
    expect(after.importedAt).not.toBe(before.importedAt);
    // the old artifact retires (no readers in flight → promptly), the new
    // one exists
    await retirementsSettled();
    await expect(access(oldArtifact)).rejects.toThrow();
    await expect(
      access(path.join(dataDir(), after.file)),
    ).resolves.toBeUndefined();
  });

  it("retains a recognized WKT column when refresh leaves every geometry blank", async () => {
    bodyOverride = "name,wkt\na,POINT (13.4 52.5)\n";
    const before = await importOne(`${base}/shapes.csv`);
    expect(before.geometryColumn).toBe("geometry");
    expect(before.crsAssumed).toBe(true);

    bodyOverride = "name,wkt\na,\nb,\n";
    const after = await refreshTable(testAccountScope(), before.name);
    expect(after).toMatchObject({
      geometryColumn: "geometry",
      geometryType: null,
      rowCount: 2,
      crsAssumed: true,
    });
  });

  it("the first evaluation after a refresh answers from the new artifact", async () => {
    const before = await importOne(`${base}/points.csv`);
    // Bind the view by actually evaluating — the dangerous transition is a
    // table that is already bound when its artifact swaps underneath it.
    expect(await evalCount(before.name)).toBe(2);

    rows = 7;
    await refreshTable(testAccountScope(), before.name);
    // The registry row is necessary but not sufficient: the answer must
    // come through the catalog view, from the new artifact.
    expect(await evalCount(before.name)).toBe(7);
  });

  it("a deleted name reclaimed by a new import answers the newcomer, not the ghost", async () => {
    // The skip keys on identity AND artifact: a re-import under a
    // reclaimed name mints both anew, and the bound old view must not
    // survive it. The reclaimed-name race test checks metadata only;
    // this one binds the outgoing view and evaluates the newcomer
    // (the rule's re-import conjunct).
    const before = await importOne(`${base}/points.csv`);
    expect(await evalCount(before.name)).toBe(2); // bound

    await removeTable(testAccountScope(), before.name);
    rows = 5;
    const reclaimed = await importOne(`${base}/points.csv`);
    expect(reclaimed.name).toBe(before.name);
    expect(reclaimed.id).not.toBe(before.id);

    expect(await evalCount(reclaimed.name)).toBe(5);
  });

  it("re-enters the egress policy: a de-allowlisted source refuses to refresh", async () => {
    const before = await importOne(`${base}/points.csv`);
    delete process.env.DEZFIL_EGRESS_ALLOWLIST;
    await expect(refreshTable(testAccountScope(), before.name)).rejects.toMatchObject({
      code: "egress_blocked",
      status: 403,
    });
    // and the previous data is still served, untouched
    expect(getTableByName(before.name)?.rowCount).toBe(2);
  });

  it("leaves the previous data fully intact when the source is down", async () => {
    const before = await importOne(`${base}/points.csv`);
    failNext = true;
    await expect(refreshTable(testAccountScope(), before.name)).rejects.toMatchObject({
      code: "remote_fetch_failed",
    });
    const still = getTableByName(before.name);
    expect(still?.rowCount).toBe(2);
    expect(still?.file).toBe(before.file);
    await expect(
      access(path.join(dataDir(), before.file)),
    ).resolves.toBeUndefined();
  });

  it("keeps the rows of a GeoJSON whose link now gives records that are no features", async () => {
    const feature = (name: string) => ({ type: "Feature", properties: { name }, geometry: { type: "Point", coordinates: [13.4, 52.5] } });
    bodyOverride = JSON.stringify({ type: "FeatureCollection", features: ["a", "b", "c"].map(feature) });
    const imported = await importOne(`${base}/places.geojson`);
    expect(imported.rowCount).toBe(3);
    for (const records of ['{"a":1}\n{"a":2}', '{"featureType":"road"}\n{"featureType":"road"}']) {
      bodyOverride = records;
      await expect(refreshTable(testAccountScope(), imported.name)).rejects.toMatchObject({ code: "malformed_file", status: 422 });
      expect(getTableByName(imported.name)).toMatchObject({ rowCount: 3, file: imported.file });
      expect(await evalCount(imported.name)).toBe(3);
    }
  });

  it.each([
    ["a sign-in page", "<!DOCTYPE html>\n<html lang=\"de\">\n<head><title>Anmelden, bitte</title></head>\n<body><form></form></body></html>\n"],
    ["a page behind a byte order mark, a blank line and a remark", "\uFEFF\n<!-- cached, 3 -->\n<HTML><body>gone</body></HTML>"],
    ["a page that only leads on", "<script>location.href='/login'</script>\n"],
  ])("keeps the rows of a CSV whose link now answers with %s", async (_, page) => {
    const before = await importOne(`${base}/points.csv`);
    bodyOverride = page;
    await expect(refreshTable(testAccountScope(), before.name)).rejects.toMatchObject({
      code: "malformed_file", status: 422,
      message: `There is a web page at ${base}/points.csv, not a file. Open the link in a browser: it may ask for a sign-in, or have expired.`,
    });
    expect(getTableByName(before.name)).toMatchObject({ rowCount: 2, file: before.file, geometryType: "POINT" });
    expect(await evalCount(before.name)).toBe(2);
  });

  it.each([
    ["a message", '{"error":"This link has expired"}\n'],
    ["words alone", "Too many requests\n"],
    ["another table", "station,wert\nZoo,1\n"],
  ])("keeps the rows of a CSV whose link now holds %s, with none of its columns", async (_, other) => {
    const before = await importOne(`${base}/points.csv`);
    bodyOverride = other;
    await expect(refreshTable(testAccountScope(), before.name)).rejects.toMatchObject({ code: "malformed_file", status: 422, message: expect.stringContaining("none of this table's columns") });
    expect(getTableByName(before.name)).toMatchObject({ rowCount: 2, file: before.file });
    expect(await evalCount(before.name)).toBe(2);
    // No half-made file stays behind, and the right file is taken again.
    expect((await readdir(path.join(dataDir(), "tables"))).filter((file) => file.endsWith(".parquet"))).toHaveLength(1);
    bodyOverride = null;
    rows = 3;
    expect((await refreshTable(testAccountScope(), before.name)).rowCount).toBe(3);
  });

  it("keeps a table whose names were no header, and one that is its geometry alone", async () => {
    const message = "Too many requests\n", long = `${message}Try again later\nin a minute\n`;
    const suspect = await readFile(path.join(process.cwd(), "e2e", "fixtures", "broken-header.csv"), "utf8");
    for (const [file, text, others] of [["suspect", suspect, [message]], ["nameless", "1,2.5,Zoo\n2,3.5,Mitte\n", [message, long]],
      ["shapes", 'wkt\n"POINT (13.4 52.5)"\n"POINT (13.5 52.6)"\n', [message, long]]] as const) {
      bodyOverride = text;
      const before = await importOne(`${base}/${file}.csv`);
      for (const other of others) {
        bodyOverride = other;
        await expect(refreshTable(testAccountScope(), before.name), `${file}: ${other}`).rejects.toMatchObject({ code: "malformed_file", status: 422 });
        expect(getTableByName(before.name)).toMatchObject({ file: before.file, rowCount: before.rowCount, geometryType: before.geometryType });
      }
      bodyOverride = text;
      expect((await refreshTable(testAccountScope(), before.name)).rowCount).toBe(before.rowCount);
    }
  });

  it("takes a file whose columns are all called something else, with as many rows, shapes and kinds", async () => {
    rows = 12;
    const before = await importOne(`${base}/points.csv`), list = (names: string, many: number) => `${names}\n${Array.from({ length: many }, (_, i) => `p${i},52.${i + 10},13.${i + 10}`).join("\n")}\n`;
    // Half the rows, no shapes, or a column more: it may be another table.
    for (const other of [list("Ort,Breitengrad,Längengrad", 5), list("Ort,Breite,Höhe", 12), list("Ort,Breitengrad,Längengrad", 12).replaceAll("\n", ",x\n")]) {
      bodyOverride = other;
      await expect(refreshTable(testAccountScope(), before.name), other.slice(0, 40)).rejects.toMatchObject({ code: "malformed_file" });
    }
    bodyOverride = list("Ort,Breitengrad,Längengrad", 11);
    expect(await refreshTable(testAccountScope(), before.name)).toMatchObject({ rowCount: 11, geometryType: "POINT" });
  });

  it("knows a column whose name is written in another way", async () => {
    bodyOverride = "Zahl der Orte,Höhe\n3,x\n";
    const before = await importOne(`${base}/places.csv`);
    for (const names of ["zahl_der_orte,a", "b,Ho\u0308he", "c,HÖHE"]) {
      bodyOverride = "Zahl der Orte,Höhe\n3,x\n";
      await refreshTable(testAccountScope(), before.name);
      bodyOverride = `${names}\n4,y\n`;
      await expect(refreshTable(testAccountScope(), before.name), names).resolves.toMatchObject({ rowCount: 1 });
    }
  });

  it.each([
    ["two columns of a message", "id,name\n1,Zoo\n2,Mitte\n", "code,message\n403,Forbidden\n"],
    ["a sentence with a comma", "ort,art\nZoo,a\nMitte,b\n", "Sorry, too many requests\nPlease wait, then retry\n"],
    ["a sentence with a comma, without a header before", "1,2.5,Zoo\n2,3.5,Mitte\n", "Sorry, too many requests\nPlease wait, then retry\n"],
    ["a state in place of coordinates", "lat,lon\n52.5,13.4\n52.6,13.5\n", "code,status\n403,1\n404,2\n"],
    ["a sentence with many commas, without a header before", "1,2.5,Zoo\n2,3.5,Mitte\n", "Sorry, not now, not here, not yet\nPlease, wait, a little, more\n"],
    ["another table, without a header before", "1,2.5,Zoo\n2,3.5,Mitte\n", "a,b,c,d,e\n1,2,3,4,5\n2,3,4,5,6\n"],
  ])("keeps the rows of a small CSV whose link now holds %s", async (_, text, other) => {
    bodyOverride = text;
    const before = await importOne(`${base}/small.csv`);
    bodyOverride = other;
    await expect(refreshTable(testAccountScope(), before.name)).rejects.toMatchObject({ code: "malformed_file", status: 422 });
    expect(getTableByName(before.name)).toMatchObject({ file: before.file, rowCount: 2, geometryType: before.geometryType });
  });

  it("keeps the rows of a GeoJSON whose link now holds other features, and takes one without any", async () => {
    const collection = (...properties: object[]) => JSON.stringify({ type: "FeatureCollection", features: properties.map((one) => ({ type: "Feature", properties: one, geometry: { type: "Point", coordinates: [13.4, 52.5] } })) });
    bodyOverride = collection({ name: "a", size: 1 }, { name: "b", size: 2 });
    const before = await importOne(`${base}/places.geojson`);
    bodyOverride = collection({ station: "x" });
    await expect(refreshTable(testAccountScope(), before.name)).rejects.toMatchObject({ code: "malformed_file", message: expect.stringContaining("none of this table's columns") });
    expect(getTableByName(before.name)).toMatchObject({ rowCount: 2, file: before.file });
    bodyOverride = collection();
    expect((await refreshTable(testAccountScope(), before.name)).rowCount).toBe(0);
  });

  it("keeps the rows of a Parquet file whose link now holds another one", async () => {
    const parquet = async (select: string) => {
      const file = path.join(dir, "made.parquet");
      await withConnection((conn) => conn.run(`COPY (${select}) TO '${file}' (FORMAT PARQUET)`));
      return readFile(file);
    };
    bodyOverride = await parquet("SELECT 1 AS id, ST_Point(13.4, 52.5) AS geom");
    const before = await importOne(`${base}/places.parquet`);
    bodyOverride = await parquet("SELECT 7 AS z");
    await expect(refreshTable(testAccountScope(), before.name)).rejects.toMatchObject({ code: "malformed_file", status: 422 });
    expect(getTableByName(before.name)).toMatchObject({ rowCount: 1, file: before.file, geometryType: "POINT" });
    bodyOverride = await parquet("SELECT 1 AS id, ST_Point(13.4, 52.5) AS shape UNION ALL SELECT 2, ST_Point(13.5, 52.5)");
    expect(await refreshTable(testAccountScope(), before.name)).toMatchObject({ rowCount: 2, geometryColumn: "shape" });
  });

  it("takes a file of which one column is left, its name in other letters, and one without rows", async () => {
    const before = await importOne(`${base}/points.csv`);
    bodyOverride = "NAME,height\nZoo,34\n";
    expect(await refreshTable(testAccountScope(), before.name)).toMatchObject({ rowCount: 1, geometryColumn: null });
    bodyOverride = "name,height\n";
    expect((await refreshTable(testAccountScope(), before.name)).rowCount).toBe(0);
  });

  it("refuses to refresh an uploaded table, specifically", async () => {
    const src = path.join(dir, "plain.csv");
    await writeFile(src, "name,value\na,1\n");
    const uploaded = await ingestFile(testAccountScope(), src, "plain.csv");
    await expect(refreshTable(testAccountScope(), uploaded.name)).rejects.toMatchObject({
      code: "not_refreshable",
    });
  });

  it("drops tile records of dependent layers so renders rebuild", async () => {
    const before = await importOne(`${base}/points.csv`);
    seedDependentLayer(before.name, "layer-dep");
    seedDependentLayer("other_table", "layer-other");

    await refreshTable(testAccountScope(), before.name);
    expect(getTileRecord("layer-dep")).toBeNull();
    expect(getTileRecord("layer-other")).not.toBeNull();
  });

  it("invalidateTilesForTable reaches the layers whose tiles recorded the dataset", () => {
    seedDataset("stations");
    seedDependentLayer("stations", "layer-a");
    expect(invalidateTilesForTable(testAccountScope(), "stations")).toBe(1);
    expect(invalidateTilesForTable(testAccountScope(), "stations")).toBe(0);
  });

  it("does not treat identifier neighbors as references", () => {
    for (const name of ["roads", "main_roads", "roads_2", "a_b", "axb"]) seedDataset(name);
    // Substring neighbors on both sides of the name...
    seedDependentLayer("main_roads", "layer-sub");
    seedDependentLayer("roads_2", "layer-suffix");
    expect(invalidateTilesForTable(testAccountScope(), "roads")).toBe(0);
    // ...and an underscore in the refreshed name is not a wildcard.
    seedDependentLayer("axb", "layer-underscore");
    expect(invalidateTilesForTable(testAccountScope(), "a_b")).toBe(0);
    // The neighbors' own refreshes still find them.
    expect(invalidateTilesForTable(testAccountScope(), "main_roads")).toBe(1);
    expect(invalidateTilesForTable(testAccountScope(), "roads_2")).toBe(1);
  });

  it("still invalidates genuine references in any written form", () => {
    seedDataset("stations");
    // The engine binds identifiers case-insensitively; quoting is bounding.
    seedDependentLayer("Stations", "layer-cased");
    seedDependentLayer('"stations"', "layer-quoted");
    expect(invalidateTilesForTable(testAccountScope(), "stations")).toBe(2);
  });

  it("refuses a second refresh of the same table while one runs, then allows the next", async () => {
    const before = await importOne(`${base}/points.csv`);
    rows = 5;
    // The fence is claimed before the first await, so the conflict is
    // deterministic — no timing games.
    const first = refreshTable(testAccountScope(), before.name);
    await expect(refreshTable(testAccountScope(), before.name)).rejects.toMatchObject({
      code: "refresh_in_flight",
      status: 409,
    });
    const settled = await first;
    expect(settled.rowCount).toBe(5);
    // The fence released: the next refresh runs, and the directory holds
    // exactly the one registered artifact.
    rows = 3;
    const again = await refreshTable(testAccountScope(), before.name);
    expect(again.rowCount).toBe(3);
    await retirementsSettled();
    const files = await readdir(path.join(dataDir(), "tables"));
    expect(files).toEqual([path.basename(again.file)]);
  });

  it("reports success when post-commit cleanup stumbles", async () => {
    const before = await importOne(`${base}/points.csv`);
    // Injection: tile invalidation cannot run — its table is gone. The
    // committed swap must still be the answer the caller reads.
    metadataDb().prepare(`DROP TABLE layer_tiles`).run();
    rows = 4;
    const after = await refreshTable(testAccountScope(), before.name);
    expect(after.rowCount).toBe(4);
    expect(getTableByName(before.name)?.rowCount).toBe(4);
    expect(getTableByName(before.name)?.file).toBe(after.file);
  });

  it("lets distinct tables refresh concurrently and releases the fence on failure", async () => {
    const a = await importOne(`${base}/alpha.csv`);
    const b = await importOne(`${base}/beta.csv`);
    const [ra, rb] = await Promise.all([
      refreshTable(testAccountScope(), a.name),
      refreshTable(testAccountScope(), b.name),
    ]);
    expect(ra.name).toBe(a.name);
    expect(rb.name).toBe(b.name);

    failNext = true;
    await expect(refreshTable(testAccountScope(), a.name)).rejects.toMatchObject({
      code: "remote_fetch_failed",
    });
    failNext = false;
    // A failed refresh does not wedge the unit.
    await expect(refreshTable(testAccountScope(), a.name)).resolves.toMatchObject({
      name: a.name,
    });
  });

  it("answers not_found and leaves no candidate when the table is deleted mid-refresh", async () => {
    const before = await importOne(`${base}/points.csv`);
    // The delete lands while the refresh is fetching its source — the row is
    // gone by the time the candidate tries to swap in.
    onRequest = () => {
      metadataDb()
        .prepare(`DELETE FROM data_tables WHERE name = ?`)
        .run(before.name);
    };
    await expect(refreshTable(testAccountScope(), before.name)).rejects.toMatchObject({
      code: "not_found",
      status: 404,
    });
    // The candidate was cleaned up: the only artifact left is the old one
    // (this injection bypassed the delete service, which owns its removal).
    const files = await readdir(path.join(dataDir(), "tables"));
    expect(files).toEqual([path.basename(before.file)]);
  });

  it("resolves refresh racing delete deterministically in both orders", async () => {
    // Order A: the delete service runs while the refresh is building.
    const a = await importOne(`${base}/alpha.csv`);
    let pendingDelete: Promise<void> | undefined;
    onRequest = () => {
      pendingDelete = removeTable(testAccountScope(), a.name);
    };
    await expect(refreshTable(testAccountScope(), a.name)).rejects.toMatchObject({
      code: "not_found",
      status: 404,
    });
    await pendingDelete;
    expect(getTableByName(a.name)).toBeNull();

    // Order B: the refresh arrives after the delete began.
    onRequest = null;
    const b = await importOne(`${base}/beta.csv`);
    const del = removeTable(testAccountScope(), b.name);
    await expect(refreshTable(testAccountScope(), b.name)).rejects.toMatchObject({
      code: "not_found",
      status: 404,
    });
    await del;

    // Either order: the tables end deleted and zero files remain — no old
    // artifact, no new one, no candidate.
    expect(getTableByName(b.name)).toBeNull();
    await retirementsSettled();
    expect(await readdir(path.join(dataDir(), "tables"))).toEqual([]);
  });

  it("a fresh evaluation omits vanished tables even when deletion bypasses invalidation", async () => {
    const before = await importOne(`${base}/points.csv`);
    await boundedEvaluation(async (conn) => {
      await conn.runAndReadAll(`SELECT count(*) FROM points`);
    }, { scope: testAccountScope() });
    // Bypass the delete service and its artifact-cache invalidation. A fresh
    // connection must mount the current registry, never an earlier view.
    metadataDb()
      .prepare(`DELETE FROM data_tables WHERE name = ?`)
      .run(before.name);
    const failure = await evaluationFailure(boundedEvaluation(async (conn) => {
      await conn.runAndReadAll(`SELECT * FROM points`);
    }, { scope: testAccountScope() }));
    expect(failure).toEqual({ code: "sql_error", status: 400,
      message: "The query refers to an unknown table.", extra: {} });
  });

  it("a deleted table answers unknown-table SQL, like a never-imported name", async () => {
    const before = await importOne(`${base}/points.csv`);
    // Mount the table on an evaluation-local connection, then delete it.
    await boundedEvaluation(async (conn) => {
      await conn.runAndReadAll(`SELECT count(*) FROM points`);
    }, { scope: testAccountScope() });
    await removeTable(testAccountScope(), before.name);

    const errorOf = (sql: string) =>
      evaluationFailure(boundedEvaluation(async (conn) => {
        await conn.runAndReadAll(sql);
      }, { scope: testAccountScope() }));
    const deleted = await errorOf(`SELECT * FROM points`);
    const never = await errorOf(`SELECT * FROM never_imported`);
    expect(deleted).toEqual(never);
    expect(deleted).toEqual({ code: "sql_error", status: 400,
      message: "The query refers to an unknown table.", extra: {} });
  });

  it("never yanks the artifact from an in-flight evaluation; retirement lands after it settles", async () => {
    const before = await importOne(`${base}/points.csv`);
    const oldArtifact = path.join(dataDir(), before.file);

    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    let sawFirstCount!: () => void;
    const firstCounted = new Promise<void>((r) => (sawFirstCount = r));

    // An evaluation binds the pre-refresh artifact path, then holds the
    // floor while the refresh commits underneath it.
    const evaluation = boundedEvaluation(async (conn) => {
      const a = await conn.runAndReadAll(
        `SELECT count(*)::INT AS c FROM points`,
      );
      sawFirstCount();
      await gate;
      const b = await conn.runAndReadAll(
        `SELECT count(*)::INT AS c FROM points`,
      );
      return [Number(a.getRowObjects()[0].c), Number(b.getRowObjects()[0].c)];
    }, { scope: testAccountScope() });
    await firstCounted;

    rows = 6;
    await refreshTable(testAccountScope(), before.name);
    // Committed — but the old artifact is retired, not removed: the
    // in-flight evaluation still holds it.
    await expect(access(oldArtifact)).resolves.toBeUndefined();

    release();
    // The held evaluation completes against the old data — no engine file
    // error — and only then does the retirement land.
    await expect(evaluation).resolves.toEqual([2, 2]);
    await retirementsSettled();
    await expect(access(oldArtifact)).rejects.toThrow();

    // An evaluation started after the commit reads the refreshed data.
    const fresh = await boundedEvaluation(async (conn) => {
      const r = await conn.runAndReadAll(
        `SELECT count(*)::INT AS c FROM points`,
      );
      return Number(r.getRowObjects()[0].c);
    }, { scope: testAccountScope() });
    expect(fresh).toBe(6);
  });

  it("cannot resurrect a name reclaimed by a newer import mid-refresh", async () => {
    const before = await importOne(`${base}/points.csv`);
    // Mid-build, the table is deleted and its name reclaimed by a brand-new
    // import (different id). The refresh of the dead table must not write
    // into the newcomer.
    onRequest = () => {
      metadataDb()
        .prepare(`DELETE FROM data_tables WHERE name = ?`)
        .run(before.name);
      insertTable(testAccountScope(), {
        ...before,
        id: "reclaimed-id",
        file: "tables/reclaimed.parquet",
        rowCount: 1,
      });
    };
    await expect(refreshTable(testAccountScope(), before.name)).rejects.toMatchObject({
      code: "not_found",
      status: 404,
    });
    const survivor = getTableByName(before.name);
    expect(survivor?.id).toBe("reclaimed-id");
    expect(survivor?.file).toBe("tables/reclaimed.parquet");
    expect(survivor?.rowCount).toBe(1);
  });
});

describe("mutations committing during an in-flight registration pass", () => {
  /**
   * Pin a registration pass mid-flight: a long statement occupies the
   * same connection, so the pass's own statements — queued behind it on
   * the same connection — genuinely span the mutation each test commits.
   * The pass snapshots the registry before the mutation and finishes after
   * it, which is exactly the window under test. `settled` lets
   * each test PROVE the overlap happened rather than assume it.
   *
   * Every pass creates connection-local views, even with warm artifact
   * metadata. Reset also exercises mounting without that cached metadata.
   */
  async function pinnedPass() {
    resetQueryInstance();
    const conn = await connectQueryInstance();
    const slow = conn.runAndReadAll(
      `SELECT sum(range) AS s FROM range(500000000)`,
    );
    let done = false;
    const pass = registerTableViews(testAccountScope(), conn).finally(() => {
      done = true;
    });
    return {
      settled: () => done,
      drain: async () => {
        await slow;
        await pass;
        conn.disconnectSync();
      },
    };
  }

  it("an upload committing mid-pass is seen by the first evaluation after it", async () => {
    await importOne(`${base}/points.csv`);
    expect(await evalCount("points")).toBe(2);

    const pin = await pinnedPass();
    const src = path.join(dir, "fresh.csv");
    await writeFile(src, "name,lat,lon\nx,52.1,13.1\ny,52.2,13.2\nz,52.3,13.3\n");
    await ingestFile(testAccountScope(), src, "fresh.csv");
    // The mutation committed while the pass was genuinely in flight.
    expect(pin.settled()).toBe(false);
    await pin.drain();

    expect(await evalCount("fresh")).toBe(3);
  });

  it("a refresh committing mid-pass answers from its new artifact afterwards", async () => {
    const before = await importOne(`${base}/points.csv`);
    expect(await evalCount(before.name)).toBe(2);

    const pin = await pinnedPass();
    rows = 9;
    await refreshTable(testAccountScope(), before.name);
    expect(pin.settled()).toBe(false);
    await pin.drain();

    expect(await evalCount(before.name)).toBe(9);
  });

  it("a delete committing mid-pass stops answering afterwards", async () => {
    await importOne(`${base}/points.csv`);
    expect(await evalCount("points")).toBe(2);

    const pin = await pinnedPass();
    // The registry row goes while the older connection is still mounting.
    // Its local snapshot cannot carry the deleted name into a new evaluation.
    const removal = removeTable(testAccountScope(), "points");
    expect(pin.settled()).toBe(false);
    await pin.drain();
    await removal;

    const deleted = await evaluationFailure(evalCount("points"));
    expect(deleted).toEqual(await evaluationFailure(evalCount("never_imported")));
    expect(deleted).toEqual({ code: "sql_error", status: 400,
      message: "The query refers to an unknown table.", extra: {} });
  });
});

describe("the suspect-header warning across refreshes", () => {
  it("a refresh recomputes the warning in both directions", async () => {
    bodyOverride = null; // the ordinary clean shape
    try {
      const before = await importOne(`${base}/moody.csv`);
      expect(before.headerSuspect).toBe(false);

      // The source loses its first line, so the names are values. A table
      // that has names keeps its rows.
      bodyOverride = await readFile(
        path.join(process.cwd(), "e2e", "fixtures", "broken-header.csv"),
        "utf8",
      );
      await expect(refreshTable(testAccountScope(), before.name)).rejects.toMatchObject({ code: "malformed_file" });
      expect(getTableByName(before.name)).toMatchObject({ rowCount: 2, headerSuspect: false });

      // One that never had any is read anew, and says so.
      const warned = await importOne(`${base}/nameless.csv`);
      expect(warned.headerSuspect).toBe(true);
      expect((await refreshTable(testAccountScope(), warned.name)).headerSuspect).toBe(true);

      // And a repaired source CLEARS it — the warning is a description
      // of the latest read, never a permanent stain.
      bodyOverride = null;
      rows = 12;
      const cleared = await refreshTable(testAccountScope(), warned.name);
      expect(cleared.headerSuspect).toBe(false);
    } finally {
      bodyOverride = null;
    }
  });
});
