import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { NextRequest } from "next/server";
import { closeMetadataDb } from "@/lib/metadata/db";
import { listTables } from "@/lib/metadata/tables";
import { testAccountRequest, testAccountScope } from "@/lib/test-support/accounts";
import * as source from "@/lib/net/remote-fetch";
import { ApiError } from "@/lib/api/errors";
import { resetRefreshFences } from "@/lib/ingest/fence";
import { retirementsSettled } from "@/lib/ingest/retire";
import { POST as refresh } from "@/app/api/tables/[name]/refresh/route";
import { importOverture } from "./import";
import { keepReleaseList, resetReleaseCache } from "./releases";

/** "Latest" is never a way back: asked for while Overture cannot be, it leaves
 * a newer table as it is. An older release is had by asking for it by name. */

const built: string[] = [];
let places = 1;
// No row comes from Overture here: the import takes this builder, and the
// refresh finds it in the module's place.
async function build(params: { release: string }, artifact: string) {
  built.push(params.release);
  await mkdir(path.dirname(artifact), { recursive: true });
  await writeFile(artifact, "rows");
  return { rowCount: places, geometryColumn: null, geometryType: null, crsAssumed: false as const, headerSuspect: false };
}
vi.mock("./import", async (original) => ({
  ...await original<typeof import("./import")>(),
  buildOvertureArtifact: (...args: Parameters<typeof build>) => build(...args),
}));

const root = process.env.DEZFIL_DATA_DIR!;
let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(path.join(root, "release-move-"));
  vi.stubEnv("DEZFIL_DATA_DIR", dir);
  closeMetadataDb(); resetReleaseCache(); resetRefreshFences(); built.length = 0; places = 1;
  vi.spyOn(source, "openRemote").mockRejectedValue(new ApiError("remote_fetch_failed", "no answer", 502));
});
afterEach(async () => {
  await retirementsSettled();
  vi.restoreAllMocks(); closeMetadataDb(); resetReleaseCache(); vi.unstubAllEnvs();
  await rm(dir, { recursive: true, force: true });
});

async function december(category?: string) {
  return importOverture(testAccountScope(), { theme: "places", release: "2026-12-16.0", scope: { type: "bbox", bbox: [1, 1, 1.01, 1.01] }, ...(category ? { category } : {}) }, build);
}
async function ask(name: string, release: string) {
  const request = new NextRequest(`http://localhost/api/tables/${name}/refresh`, { method: "POST", body: JSON.stringify({ release }) });
  const response = await refresh(testAccountRequest(request), { params: Promise.resolve({ name }) });
  return { status: response.status, body: await response.json() };
}

it("refuses a latest release that is older than the table's own, and changes nothing", async () => {
  const table = await december();
  built.length = 0;
  const { status, body } = await ask(table.name, "latest");
  expect([status, body.error.code]).toEqual([409, "not_refreshable"]);
  expect(body.error.message).toContain("this table already has 2026-12-16.0. It was not updated, and its data is unchanged.");
  expect(built).toEqual([]);
  expect(listTables()[0]).toMatchObject({ file: table.file, sourceParams: { release: "2026-12-16.0" } });
});

it("takes the last good list in an outage, however old, before the one that came with the server", async () => {
  const table = await december();
  keepReleaseList(["2027-01-20.0", "2026-12-16.0"]);
  vi.spyOn(Date, "now").mockReturnValue(Date.now() + 40 * 24 * 60 * 60 * 1000);
  const { status, body } = await ask(table.name, "latest");
  expect([status, body.sourceParams.release]).toEqual([200, "2027-01-20.0"]);
});

it("moves to an older release that is asked for by its name", async () => {
  const table = await december();
  const { status, body } = await ask(table.name, "2026-06-17.0");
  expect([status, body.sourceParams.release]).toEqual([200, "2026-06-17.0"]);
});

it("keeps the places of a category that the other release does not know", async () => {
  const table = await december("lawyer");
  places = 0;
  const { status, body } = await ask(table.name, "2027-01-20.0");
  expect([status, body.error.code]).toEqual([409, "not_refreshable"]);
  expect(body.error.message).toContain('no place of the category "lawyer"');
  expect(body.error.message).toContain("its data is unchanged");
  expect(listTables()[0]).toMatchObject({ file: table.file, rowCount: 1, sourceParams: { release: "2026-12-16.0", category: "lawyer" } });
  expect(await readdir(path.dirname(path.join(dir, table.file)))).toEqual([path.basename(table.file)]);
});

it("empties a table without a category where the other release has no place at all", async () => {
  const table = await december();
  places = 0;
  const { status, body } = await ask(table.name, "2027-01-20.0");
  expect([status, body.rowCount]).toEqual([200, 0]);
});
