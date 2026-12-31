import { mkdtemp, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { resetQueryInstance } from "@/lib/duckdb";
import { ingestFile } from "@/lib/ingest/ingest";
import { createLayer } from "@/lib/layer-service";
import { createMap } from "@/lib/map-service";
import { closeMetadataDb, metadataDb } from "@/lib/metadata/db";
import { readDocumentRevision } from "@/lib/metadata/revisions";
import { testAccountScope } from "@/lib/test-support/accounts";
import { publishPictureFixture } from "@/lib/test-support/picture-fixture";
import { shareProject } from "@/lib/test-support/sharing";
import { readPicture } from "./map-thumbnails";

/**
 * A map is taken out of a project while somebody's request for its picture is
 * under way. They keep the datasets the picture draws, through another
 * project, so what the picture records does not stop the answer: the map has
 * to be asked for again after the last wait, whichever that is.
 */
const during = vi.hoisted(() => ({ evidence: undefined as undefined | (() => void) }));
vi.mock("./thumbnail-evidence", async (original) => {
  const real = await original<typeof import("./thumbnail-evidence")>();
  return { ...real, imageInputs: async (...args: Parameters<typeof real.imageInputs>) => { const inputs = await real.imageInputs(...args); during.evidence?.(); return inputs; } };
});

const initialDir = process.env.DEZFIL_DATA_DIR!;
const picture = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from("roads")]);
let directory: string, map: string;
beforeEach(async () => {
  directory = await mkdtemp(path.join(initialDir, "picture-withdrawal-"));
  vi.stubEnv("DEZFIL_DATA_DIR", directory);
  closeMetadataDb(); resetQueryInstance(); during.evidence = undefined;
  const [ada] = ["ada", "bob"].map((id) => testAccountScope(undefined, id));
  await writeFile(path.join(directory, "roads.csv"), "id,lon,lat\n1,1,2\n");
  const roads = await ingestFile(ada, path.join(directory, "roads.csv"), "roads.csv");
  shareProject("ada", "P", [["bob", "viewer"]], [roads.id]);
  shareProject("ada", "Q", [["bob", "viewer"]], [roads.id]);
  map = createMap(ada, "Survey", "P").id;
  await createLayer(ada, map, { name: "Roads", sql: "SELECT * FROM roads" }, { expectedRevision: readDocumentRevision({ kind: "map", id: map })?.editRevision });
  await publishPictureFixture(ada, map, picture);
});
afterEach(async () => { closeMetadataDb(); resetQueryInstance(); vi.unstubAllEnvs(); await rm(directory, { recursive: true, force: true }); });

const absent = expect.objectContaining({ code: "not_found", status: 404 });

it("answers the picture to who reaches the map, and refuses it once the map was taken out while the answer was made", async () => {
  const bob = testAccountScope(undefined, "bob");
  expect((await readPicture(bob, map))?.bytes).toEqual(picture);
  during.evidence = () => metadataDb().prepare("UPDATE maps SET project_id = NULL WHERE id = ?").run(map);
  await expect(readPicture(bob, map)).rejects.toEqual(absent);
  // Its owner is still answered.
  expect((await readPicture(testAccountScope(undefined, "ada"), map))?.bytes).toEqual(picture);
});
