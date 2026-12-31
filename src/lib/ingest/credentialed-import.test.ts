import { mkdtempSync, readFileSync } from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { withConnection } from "@/lib/duckdb";
import { closeMetadataDb } from "@/lib/metadata/db";
import { listTables } from "@/lib/metadata/tables";
import { testAccountScope } from "@/lib/test-support/accounts";
import { keepRequestsOnThisMachine } from "@/lib/test-support/outside-requests";
import { buildGpkg } from "../../../test-support/gpkg";
import { importFromUrl, storeRefusal } from "./remote";

/**
 * The credentialed object road end to end: the engine downloads a file it
 * cannot read in place and the import lands it as a table. One loopback
 * store stands in for both addresses the road asks, the S3 address in
 * effect (the size probe) and the engine's own (the download), so nothing
 * here leaves this machine. The engine never installs an extension here,
 * so the instance's credential chain is never set up and the store is read
 * without credentials.
 */

keepRequestsOnThisMachine();

const root = process.env.DEZFIL_DATA_DIR!;
const POINTS = JSON.stringify({
  type: "FeatureCollection",
  features: [
    { type: "Feature", properties: { name: "alpha" }, geometry: { type: "Point", coordinates: [13.4, 52.5] } },
    { type: "Feature", properties: { name: "beta" }, geometry: { type: "Point", coordinates: [2.35, 48.85] } },
  ],
});

const objects = new Map<string, Buffer>();
let asked: string[];
let store: Server;
let origin: string;

/** A store answering HEAD, GET and ranged GET for the objects it holds. */
function answer(req: IncomingMessage, res: ServerResponse) {
  asked.push(`${req.method} ${req.url}`);
  // A private bucket: the store refuses every request without credentials.
  if (req.url?.startsWith("/private/")) {
    res.writeHead(403);
    res.end("<Error><Code>AccessDenied</Code></Error>");
    return;
  }
  const body = objects.get(req.url ?? "");
  if (!body) {
    res.writeHead(404);
    res.end();
    return;
  }
  const range = /^bytes=(\d+)-(\d*)$/.exec(String(req.headers.range ?? ""));
  const start = range ? Number(range[1]) : 0;
  const end = range && range[2] ? Math.min(Number(range[2]), body.length - 1) : body.length - 1;
  res.writeHead(range ? 206 : 200, {
    "content-length": String(end - start + 1),
    "accept-ranges": "bytes",
    "last-modified": new Date(0).toUTCString(),
    ...(range ? { "content-range": `bytes ${start}-${end}/${body.length}` } : {}),
  });
  res.end(req.method === "HEAD" ? undefined : body.subarray(start, end + 1));
}

beforeAll(async () => {
  store = createServer(answer);
  await new Promise<void>((resolve) => store.listen(0, "127.0.0.1", () => resolve()));
  origin = `http://127.0.0.1:${(store.address() as AddressInfo).port}`;
  objects.set("/bucket/points.geojson", Buffer.from(POINTS));
  const gpkg = path.join(mkdtempSync(path.join(root, "credentialed-import-")), "harbours.gpkg");
  buildGpkg(gpkg, [{ name: "harbours", kind: "points", rows: [[7.1, 51.1, "alpha"], [7.2, 51.2, "beta"], [7.3, 51.3, "gamma"]] }]);
  objects.set("/bucket/harbours.gpkg", readFileSync(gpkg));
});

afterAll(async () => {
  await new Promise<void>((resolve) => store.close(() => resolve()));
  await withConnection(async (conn) => {
    for (const setting of ["s3_endpoint", "s3_url_style", "s3_use_ssl", "autoinstall_known_extensions"]) {
      await conn.run(`RESET GLOBAL ${setting}`);
    }
  });
});

beforeEach(async () => {
  closeMetadataDb();
  asked = [];
  vi.stubEnv("DEZFIL_DATA_DIR", mkdtempSync(path.join(root, "credentialed-import-")));
  vi.stubEnv("DEZFIL_OBJECT_STORE_CREDENTIALS", "true");
  vi.stubEnv("DEZFIL_S3_ENDPOINT", origin);
  vi.stubEnv("DEZFIL_EGRESS_ALLOWLIST", "127.0.0.1");
  // The engine's own S3 address is the loopback store, and it installs
  // nothing: the credential chain needs an extension this machine has not
  // installed, so setting it up fails quietly, as the road allows.
  const port = new URL(origin).port;
  const settings = await withConnection(async (conn) => {
    await conn.run("SET GLOBAL autoinstall_known_extensions = false");
    await conn.run(`SET GLOBAL s3_endpoint = '127.0.0.1:${port}'`);
    await conn.run("SET GLOBAL s3_url_style = 'path'");
    await conn.run("SET GLOBAL s3_use_ssl = false");
    const read = await conn.runAndReadAll(
      "SELECT current_setting('s3_endpoint') AS endpoint, current_setting('autoinstall_known_extensions') AS install",
    );
    return read.getRowObjects()[0];
  });
  expect(settings).toEqual({ endpoint: `127.0.0.1:${port}`, install: false });
});

afterEach(() => {
  closeMetadataDb();
  vi.unstubAllEnvs();
});

it.each([
  { object: "points.geojson", name: "points", format: "geojson", rows: 2 },
  { object: "harbours.gpkg", name: "harbours", format: "geopackage", rows: 3 },
])("lands a credentialed $format import as a table", async ({ object, name, format, rows }) => {
  const result = await importFromUrl(testAccountScope(), `s3://bucket/${object}`);
  expect(result.tables).toHaveLength(1);
  expect(result.tables[0]).toMatchObject({ name, format, rowCount: rows, geometryType: "POINT" });
  expect(listTables().map((table) => table.name)).toEqual([name]);
  // The size probe and the engine's download both reached the stand-in.
  expect(asked).toContain(`HEAD /bucket/${object}`);
  expect(asked.some((request) => request.startsWith(`GET /bucket/${object}`))).toBe(true);
  expect(asked.every((request) => request.endsWith(`/bucket/${object}`))).toBe(true);
});

it.each([
  ["another store", "?s3_endpoint="],
  ["another store, behind a hash", "#?s3_endpoint="],
  ["a region, which is part of the store's address", "?s3_region="],
  ["anything else", "?version="],
])("refuses a link whose query names %s, before any request", async (_what, query) => {
  // The engine takes a store's address and region from a link's query.
  const elsewhere: string[] = [];
  const other = createServer((req, res) => { elsewhere.push(`${req.method} ${req.url}`); res.writeHead(404); res.end(); });
  await new Promise<void>((resolve) => other.listen(0, "127.0.0.1", () => resolve()));
  try {
    const link = `s3://bucket/points.geojson${query}127.0.0.1:${(other.address() as AddressInfo).port}`;
    const outcome = await importFromUrl(testAccountScope(), link).catch((error: unknown) => error);
    expect.soft(elsewhere, "nothing reaches the store the query names").toEqual([]);
    expect.soft(asked, "nor the instance's own").toEqual([]);
    expect(outcome).toMatchObject({ code: "invalid_request", status: 400, message: expect.stringContaining("cannot carry a query") });
    expect(listTables()).toEqual([]);
  } finally { await new Promise<void>((resolve) => other.close(() => resolve())); }
});

it("answers a private object read in place as a failed fetch with the credentials remedy", async () => {
  const outcome = await importFromUrl(testAccountScope(), "s3://private/points.parquet").catch((error: unknown) => error);
  expect(outcome).toMatchObject({
    code: "remote_fetch_failed",
    status: 502,
    message: "Could not fetch s3://private/points.parquet: the store does not give it out. Private buckets need credentials configured in the server environment.",
  });
  expect(listTables()).toEqual([]);
});

it("says so where the store has no such object, whatever numbers its name holds", async () => {
  await expect(importFromUrl(testAccountScope(), "s3://bucket/403.parquet")).rejects.toMatchObject({
    code: "remote_fetch_failed",
    message: "Could not fetch s3://bucket/403.parquet: there is no such file. Private buckets need credentials configured in the server environment.",
  });
});

it("refuses a file that came in the app's own words, whatever numbers they hold", async () => {
  const made = path.join(mkdtempSync(path.join(root, "credentialed-import-")), "made.parquet");
  await withConnection((conn) => conn.run(`COPY (SELECT ST_SetCRS(ST_Point(1, 2), 'srid:999404') AS geom) TO '${made}' (FORMAT PARQUET, GEOPARQUET_VERSION 'NONE')`));
  objects.set("/bucket/made.parquet", readFileSync(made));
  await expect(importFromUrl(testAccountScope(), "s3://bucket/made.parquet")).rejects.toMatchObject({
    code: "malformed_file",
    message: 'The file could not be read as geoparquet: its column "geom" names a coordinate system Dezfil does not know: "EPSG:999404". Save it again in a system with an EPSG number, such as EPSG:25832',
  });
});

it.each([
  ["HTTP Error: HTTP GET error on 'https://s/404.parquet' (HTTP 403)", "the store does not give it out"],
  ["HTTP Error: HTTP GET error reading 's3://b/x' in region 'us-east-1' (HTTP 400 Bad Request)\n\nBad Request - this can be caused by the S3 region being set incorrectly.\n* Provided region is: \"us-east-1\"", "the store did not take the request, as when the region set for it is not the one the bucket is in"],
  ["HTTP Error: HTTP GET error reading 's3://b/400' in region '' (HTTP 403 Forbidden)\n\nAuthentication Failure - this is usually caused by invalid or missing credentials.\n* No credentials are provided.", "the store does not give it out"],
  ["HTTP Error: Unable to connect to URL \"https://s/x\": 404 (Not Found).", "there is no such file"],
  ["IO Error: No files found that match the pattern \"s3://b/x\"", "there is no such file"],
  ["IO Error: Timeout was reached error for HTTP HEAD to 'https://s/x'", "the store did not answer in time"],
  ["IO Error: Could not resolve hostname error for HTTP GET to 'https://s/x'", "the store cannot be reached"],
  ["HTTP Error: HTTP GET error on 'https://s/x' (HTTP 500)", "the store answered with an error"],
])("a store's refusal is told in plain words: %s", (said, plain) => {
  expect(storeRefusal(said)).toBe(plain);
});

it("keeps the credentialed-reads remedy when the anonymous road is refused", async () => {
  vi.stubEnv("DEZFIL_OBJECT_STORE_CREDENTIALS", "false");
  const outcome = await importFromUrl(testAccountScope(), "s3://private/points.geojson").catch((error: unknown) => error);
  expect(outcome).toMatchObject({
    code: "remote_fetch_failed",
    status: 502,
    message: expect.stringContaining("If the bucket is private, download the file and upload it here. Or let this server read with its own credentials: DEZFIL_OBJECT_STORE_CREDENTIALS."),
  });
  expect(listTables()).toEqual([]);
});
