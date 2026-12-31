import { readDocumentRevision as readEditRevision } from "@/lib/metadata/revisions";
import { getLayer as readEditLayer } from "@/lib/metadata/maps";
import { testAccountScope, testAccountRequest } from "@/lib/test-support/accounts";
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { closeMetadataDb } from "@/lib/metadata/db";
import { ingestFile } from "@/lib/ingest/ingest";
import { resetQueryInstance } from "@/lib/duckdb";
import { createMap } from "@/lib/map-service";
import { createLayer, updateLayer } from "@/lib/layer-service";
import { GET } from "./route";

let dir: string;
let mapId: string;
let layerId: string;

beforeEach(async () => {
  dir = await mkdtemp(path.join(process.cwd(), ".tmp-test-"));
  process.env.DEZFIL_DATA_DIR = path.join(dir, "data");
  closeMetadataDb();
  resetQueryInstance();
  const src = path.join(dir, "w.csv");
  await writeFile(src, "name,secret,riders,lon,lat\na,s1,10,1,2\nb,s2,20,3,4\n");
  await ingestFile(testAccountScope(), src, "w.csv");
  const map = createMap(testAccountScope(), "m");
  mapId = map.id;
  const layer = await createLayer(testAccountScope(), map.id, { name: "l", sql: "SELECT * FROM w" }, { expectedRevision: readEditRevision({ kind: "map", id: map.id })?.editRevision });
  layerId = layer.id;
});

afterEach(async () => {
  closeMetadataDb();
  resetQueryInstance();
  delete process.env.DEZFIL_DATA_DIR;
  await rm(dir, { recursive: true, force: true });
});

function statement() {
  return GET(testAccountRequest(new Request(`http://localhost/api/maps/${mapId}/published-fields`)), {
    params: Promise.resolve({ id: mapId }),
  });
}

describe("published-fields statement route", () => {
  it("states the effective set per layer, matching what the wire carries", async () => {
    await updateLayer(testAccountScope(), layerId, { tooltip: ["name"], popup: [] }, { expectedRevision: readEditRevision({ kind: "map", id: (readEditLayer(layerId)?.mapId ?? "missing") })?.editRevision });
    const res = await statement();
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      layers: {
        layerId: string;
        mode: string;
        fields: { name: string; required: boolean }[];
        available: string[];
      }[];
    };
    expect(body.layers).toHaveLength(1);
    expect(body.layers[0].mode).toBe("derived");
    expect(body.layers[0].fields).toEqual([{ name: "name", required: false }]);
    expect(body.layers[0].available).toContain("secret");
  });

  it("states list mode under an override", async () => {
    await updateLayer(testAccountScope(), layerId, { publishedFields: ["riders"] }, { expectedRevision: readEditRevision({ kind: "map", id: (readEditLayer(layerId)?.mapId ?? "missing") })?.editRevision });
    const res = await statement();
    const body = await res.json();
    expect(body.layers[0].mode).toBe("list");
    expect(body.layers[0].fields).toEqual([{ name: "riders", required: false }]);
  });

  it("states that a hidden layer shares nothing (round one)", async () => {
    await updateLayer(testAccountScope(), layerId, { visible: false }, { expectedRevision: readEditRevision({ kind: "map", id: (readEditLayer(layerId)?.mapId ?? "missing") })?.editRevision });
    const res = await statement();
    const body = await res.json();
    expect(body.layers[0]).toMatchObject({
      layerId,
      hidden: true,
      fields: [],
    });
    expect(body.layers[0].available).toBeUndefined();
  });

  it("degrades per layer when a layer's SQL cannot resolve", async () => {
    await createLayer(testAccountScope(), mapId, { name: "ok", sql: "SELECT * FROM w" }, { expectedRevision: readEditRevision({ kind: "map", id: mapId })?.editRevision });
    // Break the first layer underneath (bypassing validation) by pointing
    // it at a name that no longer resolves.
    const { updateLayerFields } = await import("@/lib/metadata/maps");
    updateLayerFields(layerId, { sql: "SELECT * FROM vanished" });
    const res = await statement();
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.layers).toHaveLength(2);
    expect(body.layers[0].error).toBeTruthy();
    expect(body.layers[0].fields).toBeUndefined();
    expect(body.layers[1].fields).toBeDefined();
  });

  it("says why readers will not see a layer: hidden, read from a dataset the owner cannot open, or a query that fails", async () => {
    const basis = () => ({ expectedRevision: readEditRevision({ kind: "map", id: mapId })?.editRevision });
    const { updateLayerFields } = await import("@/lib/metadata/maps");
    // Somebody else's dataset, in a project the owner is not in.
    const other = testAccountScope(undefined, "jonas-account"), src = path.join(dir, "rates.csv");
    await writeFile(src, "name,rate,lon,lat\na,3,1,2\n");
    await ingestFile(other, src, "rates.csv");
    const add = (name: string) => createLayer(testAccountScope(), mapId, { name, sql: "SELECT * FROM w" }, basis());
    const hidden = await add("hidden"), theirs = await add("theirs"), broken = await add("broken");
    await updateLayer(testAccountScope(), hidden.id, { visible: false }, basis());
    updateLayerFields(theirs.id, { sql: "SELECT * FROM jonas_account.rates" });
    updateLayerFields(broken.id, { sql: "SELECT nowhere FROM w" });
    const { layers } = await (await statement()).json() as { layers: { name: string; unseen?: string; error?: string }[] };
    expect(layers.map(({ name, unseen }) => [name, unseen])).toEqual([["l", undefined], ["hidden", "hidden"], ["theirs", "unavailable"], ["broken", "failed"]]);
    expect(layers[2].error).toBe('The dataset "jonas_account.rates" is not available to you.');
  });
});
