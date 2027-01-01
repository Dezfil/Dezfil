import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { forgetSignInMode, outsideSignIn } from "../../../test-support/outside-sign-in";
import { resetQueryInstance } from "@/lib/duckdb";
import { ingestFile } from "@/lib/ingest/ingest";
import { createLayer } from "@/lib/layer-service";
import { createMap } from "@/lib/map-service";
import { closeMetadataDb } from "@/lib/metadata/db";
import { readDocumentRevision } from "@/lib/metadata/revisions";
import { fetchOverpass } from "@/lib/osm/overpass";
import { trustedMemoryRefusal } from "@/lib/trusted-operation";
import { renderBytesExceeded } from "@/lib/query/render-budget";
import { boundedEvaluation } from "@/lib/query/bounded";
import { testAccountScope } from "@/lib/test-support/accounts";
import { keepRequestsOnThisMachine } from "@/lib/test-support/outside-requests";
import { privateTileAccess } from "@/lib/tiles/access";
import { ensureTiles, resetTileBuilds, tileBuildsSettled } from "@/lib/tiles/build";
import { exportGeoJsonSeq } from "@/lib/tiles/export";
import { ensureTileDirs, tileScratchDir } from "@/lib/tiles/paths";
import { executeTool } from "@/lib/tools/execute";
import { buildTools } from "@/lib/tools/tools";
import { DATA_CARDS } from "@/components/settings/data-table";
import { notSetUp, settingRemedy } from "./remedy";

// The tiler that never comes to an end. Nothing else here builds tiles.
vi.mock("@/lib/tiles/tiler", async (actual) => ({
  ...await actual<typeof import("@/lib/tiles/tiler")>(),
  tilerVersion: async () => "test",
  runTiler: async () => ({ ok: false, reason: "timed_out" }),
}));
keepRequestsOnThisMachine();

let data: string | undefined;
/** An empty data folder, gone after the test. */
function dataFolder(): string {
  data = mkdtempSync(path.join(process.cwd(), ".tmp-test-"));
  vi.stubEnv("DEZFIL_DATA_DIR", data);
  closeMetadataDb();
  resetQueryInstance();
  return data;
}
afterEach(async () => {
  if (data) {
    await tileBuildsSettled();
    resetTileBuilds();
    closeMetadataDb();
    resetQueryInstance();
    rmSync(data, { recursive: true, force: true });
    data = undefined;
  }
  forgetSignInMode();
});

it.each([undefined, ""])("offers an admin change with an absent or empty variable (%s)", value => {
  vi.stubEnv("DEZFIL_QUERY_TIMEOUT_S", value);
  expect(settingRemedy("queryTimeoutS")).toBe('An admin can change "Query time limit".');
});
it.each(["5", "invalid-private-text"])("reports the lock even when the override is rejected (%s)", value => {
  vi.stubEnv("DEZFIL_QUERY_TIMEOUT_S", value);
  expect(settingRemedy("queryTimeoutS")).toBe('Change DEZFIL_QUERY_TIMEOUT_S and restart to change "Query time limit".');
  expect(settingRemedy("queryTimeoutS")).not.toContain(value);
});

/** A query the engine ended for want of memory. */
async function queryOutOfMemory(): Promise<string> {
  const refused = await boundedEvaluation(async () => { throw new Error("Out of Memory Error: could not allocate block"); },
    { scope: testAccountScope() }).catch((error: unknown) => error);
  expect(refused).toMatchObject({ code: "query_memory_exceeded", status: 400 });
  return (refused as Error).message;
}

/** A tool's file over the limit. */
async function attachmentTooLarge(name: string): Promise<string> {
  vi.stubEnv("DEZFIL_TOOL_ATTACHMENT_MAX_MB", "1");
  const large = (async () => new Response("", { headers: { "content-disposition": 'attachment; filename="big"', "content-length": "4194304" } })) as typeof fetch;
  const { body } = await executeTool(buildTools().find(tool => tool.name === name)!, { id: "l1", format: "csv" }, "http://localhost:3000", large);
  return (body as { error: { message: string } }).error.message;
}

/** An answer of OpenStreetMap's query server over twice the size it was asked for. */
async function overpassTooLarge(): Promise<string> {
  dataFolder();
  const server = createServer((_request, response) => { response.end("x".repeat(50_000)); });
  await new Promise<void>(resolve => { server.listen(0, "127.0.0.1", resolve); });
  try {
    vi.stubEnv("DEZFIL_EGRESS_ALLOWLIST", "127.0.0.1");
    vi.stubEnv("DEZFIL_OVERPASS_URL", `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/interpreter`);
    vi.stubEnv("DEZFIL_OVERPASS_MAXSIZE_MB", "0.001");
    const refused = await fetchOverpass("[out:json];way;out;").catch((error: unknown) => error);
    expect(refused).toMatchObject({ code: "remote_too_large", status: 413 });
    return (refused as Error).message;
  } finally { await new Promise(resolve => { server.close(resolve); }); }
}

/** A layer whose tiles take longer than they may. */
async function tilingTimedOut(): Promise<string> {
  const file = path.join(dataFolder(), "stops.csv"), scope = testAccountScope();
  writeFileSync(file, "name,lon,lat\nzoo,13.33,52.51\n");
  await ingestFile(scope, file, "stops.csv");
  const map = createMap(scope, "m"), sql = "SELECT * FROM stops";
  const layer = await createLayer(scope, map.id, { name: "Stops", sql }, { expectedRevision: readDocumentRevision({ kind: "map", id: map.id })?.editRevision });
  const access = privateTileAccess(scope, layer.id);
  const input = { layerId: layer.id, sql, filters: [], geometryColumn: "geometry", columns: ["name"], projection: "" };
  ensureTiles(access, input);
  await tileBuildsSettled();
  const failed = ensureTiles(access, input);
  expect(failed.state).toBe("failed");
  return (failed as { error: string }).error;
}

/** A layer whose features take longer to write out for its tiles than they may. */
async function tileExportTimedOut(): Promise<string> {
  dataFolder();
  ensureTileDirs();
  vi.stubEnv("DEZFIL_TILE_BUILD_TIMEOUT_S", "0.1");
  const refused = await exportGeoJsonSeq(testAccountScope(),
    { sql: "SELECT ST_Point(i % 180, 0) AS geometry FROM range(1000000000) AS t(i)", filters: [], geometryColumn: "geometry", columns: [] },
    path.join(tileScratchDir(), "slow.geojsonl")).catch((error: unknown) => error);
  expect(refused).toMatchObject({ code: "tile_build_timeout", status: 422 });
  return (refused as Error).message;
}

describe("advice at a limit that only the environment sets", () => {
  const limits: { what: string; message: () => string | Promise<string>; own: string; outside: string }[] = [
    { what: "a query's memory", message: queryOutOfMemory,
      own: "Narrow it down, or raise DEZFIL_QUERY_MEMORY_MB.", outside: "Narrow it down, or ask whoever runs this server." },
    { what: "an import's memory", message: () => trustedMemoryRefusal("Import", "memory", 3072).message,
      own: "Reduce the work, or raise DEZFIL_TRUSTED_MEMORY_MB and restart.", outside: "Reduce the work, or ask whoever runs this server." },
    { what: "a layer's bytes", message: () => renderBytesExceeded(10).message,
      own: "Filter or summarize it, or raise DEZFIL_RENDER_CAP_BYTES and restart.", outside: "Filter or summarize it, or ask whoever runs this server." },
    { what: "a tool's file", message: () => attachmentTooLarge("export_layer_data"),
      own: "Narrow the export (filter the layer), or raise DEZFIL_TOOL_ATTACHMENT_MAX_MB.",
      outside: "Narrow the export (filter the layer), or ask whoever runs this server." },
    { what: "an answer of OpenStreetMap's query server", message: overpassTooLarge,
      own: "exceeded the local bound of 0 MB (2× DEZFIL_OVERPASS_MAXSIZE_MB). Narrow the area or the tags and retry.",
      outside: "exceeded the local bound of 0 MB. Narrow the area or the tags and retry." },
    { what: "the time a tiler has", message: tilingTimedOut,
      own: "Preparing this layer for the map took longer than 600 seconds. Filter it, or raise DEZFIL_TILE_BUILD_TIMEOUT_S.",
      outside: "Preparing this layer for the map took longer than 600 seconds. Filter it, or ask whoever runs this server." },
    { what: "the time to write out a layer for its tiles", message: tileExportTimedOut,
      own: "Preparing this layer for the map took longer than 0 seconds. Filter it, or raise DEZFIL_TILE_BUILD_TIMEOUT_S.",
      outside: "Preparing this layer for the map took longer than 0 seconds. Filter it, or ask whoever runs this server." },
  ];
  it.each(limits)("names the variable to a person who runs the server: $what", async ({ message, own }) => {
    expect((await message()).endsWith(own)).toBe(true);
  });
  it.each(limits)("names none to a person who signs in through an outside service: $what", async ({ message, outside }) => {
    outsideSignIn();
    const said = await message();
    expect(said.endsWith(outside), said).toBe(true);
    expect(said).not.toMatch(/DEZFIL_|restart/);
  });
});

describe("a setting's remedy where an outside service signs people in", () => {
  it("names who can change a locked setting, and neither its variable nor a restart", () => {
    outsideSignIn();
    vi.stubEnv("DEZFIL_QUERY_TIMEOUT_S", "5");
    expect(settingRemedy("queryTimeoutS")).toBe('Whoever runs this server can change "Query time limit".');
  });
  it.each([
    ["uploadMaxMb", "DEZFIL_UPLOAD_MAX_MB", 'Use a smaller file. Whoever runs this server can change "Largest upload".'],
    ["remoteMaxMb", "DEZFIL_REMOTE_MAX_MB", 'Use a smaller file. Whoever runs this server can change "Largest link import".'],
    ["remoteTimeoutS", "DEZFIL_REMOTE_TIMEOUT_S", 'Try again later, or use a smaller file. Whoever runs this server can change "Link import time limit".'],
    ["dataProcessingTimeoutS", "DEZFIL_DATA_PROCESSING_TIMEOUT_S", 'Try it with less data. Whoever runs this server can change "Data processing time limit".'],
  ] as const)("says first what the person can do about %s, and nothing new without the service", (key, variable, outside) => {
    vi.stubEnv(variable, "60");
    expect(settingRemedy(key)).toMatch(new RegExp(`^Change ${variable} and restart to change "[^"]+"\\.$`));
    outsideSignIn();
    expect(settingRemedy(key)).toBe(outside);
  });
  it("still leaves an open setting to an admin", () => {
    outsideSignIn();
    expect(settingRemedy("queryTimeoutS")).toBe('An admin can change "Query time limit".');
  });
});

describe("a service that is not set up", () => {
  const services = [["geocoderUrl", "DEZFIL_GEOCODER_URL"], ["isochroneUrl", "DEZFIL_ISOCHRONE_URL"]] as const;
  // The name a person then looks for: the card's, not the setting's own.
  const cardOf = (key: string) => DATA_CARDS.find(card => card.rows.some(row => row.kind === "address" && row.key === key))!.title;

  it.each(services)("says so by the name its card has in Settings, and who can set it (%s)", (key, variable) => {
    vi.stubEnv(variable, undefined);
    expect(notSetUp(key)).toBe(`Not set up on this server. An admin can set “${cardOf(key)}”.`);
    outsideSignIn();
    expect(notSetUp(key)).toBe(`Not set up on this server. An admin can set “${cardOf(key)}”.`);
  });

  it.each(services)("names whoever can set it while the server fixes it (%s)", (key, variable) => {
    // A variable set to nothing fixes the setting and still sets no address.
    vi.stubEnv(variable, "  ");
    expect(notSetUp(key)).toBe(`Not set up on this server. Change ${variable} and restart to set “${cardOf(key)}”.`);
    outsideSignIn();
    expect(notSetUp(key)).toBe(`Not set up on this server. Whoever runs this server can set “${cardOf(key)}”.`);
  });
});

it("asks nobody to raise a variable without asking first who runs the server", () => {
  const lines = (readdirSync("src/lib", { recursive: true }) as string[])
    .filter(file => file.endsWith(".ts") && !file.endsWith(".test.ts"))
    .flatMap(file => readFileSync(path.join("src/lib", file), "utf8").split("\n").map(line => `${file}: ${line.trim()}`))
    // The API's description is written once, for every instance.
    .filter(line => /\braise DEZFIL_|\d× DEZFIL_/i.test(line) && !/^api\/(openapi|error-catalogue)/.test(line));
  expect(lines.length).toBeGreaterThan(5);
  expect(lines.filter(line => !line.includes("serverAdvice("))).toEqual([]);
});
