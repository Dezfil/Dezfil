import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { gateRequest } from "@/lib/auth/gate";
import { metadataDb } from "@/lib/metadata/db";
import type { DataTable } from "@/lib/metadata/tables";
import * as service from "@/lib/table-pictures/service";
import * as store from "@/lib/table-pictures/store";
import { tablePictureHeight } from "@/lib/table-pictures/shape";
import { removeTable } from "@/lib/table-service";
import { testAccountRequest, testAccountScope } from "@/lib/test-support/accounts";
import { cleanupGeometryTest, setupGeometryTest, stored } from "@/lib/test-support/geometry";
import { shareProject, unfileDataset } from "@/lib/test-support/sharing";
import { tablePictureBrowser, webpOf } from "@/lib/test-support/table-pictures";
import { GET } from "./route";

let dir: string, pictures: service.TablePictures, fake: ReturnType<typeof tablePictureBrowser>, table: DataTable;
beforeEach(async () => {
  dir = await setupGeometryTest();
  fake = tablePictureBrowser();
  pictures = new service.TablePictures({ baseUrl: "http://fixture.test", available: () => true, mapsDue: () => false, driver: fake.driver });
  vi.spyOn(service, "tablePictures").mockReturnValue(pictures);
  table = await stored("SELECT ST_Point(13, 52) AS geom", { geometryColumn: "geom", geometryType: "POINT" });
});
afterEach(async () => { await pictures.drain(); pictures.clear(); pictures.tick(); vi.restoreAllMocks(); await cleanupGeometryTest(dir); });

const get = async (account = "test-account", { query = "", name = table.id, headers = {} }: { query?: string; name?: string; headers?: Record<string, string> } = {}) =>
  GET(testAccountRequest(new Request(`http://dezfil.test/api/tables/${encodeURIComponent(name)}/picture${query}`, { headers }), undefined, account), { params: Promise.resolve({ name }) });
async function made() { expect((await get()).status).toBe(202); await pictures.drain(); }

it("says that a picture is being made, then answers it, to be asked for again at every use", async () => {
  const first = await get();
  expect([first.status, await first.json(), first.headers.get("cache-control")]).toEqual([202, { state: "making" }, "private, no-store"]);
  await pictures.drain();
  const answer = await get();
  expect(answer.status).toBe(200);
  expect(Object.fromEntries(["content-type", "cache-control", "vary"].map((name) => [name, answer.headers.get(name)])))
    .toEqual({ "content-type": "image/webp", "cache-control": "private, no-cache", vary: "Cookie" });
  expect(new Uint8Array(await answer.arrayBuffer())).toEqual(webpOf(272, tablePictureHeight(272)));
  const again = await get(undefined, { headers: { "if-none-match": answer.headers.get("etag")! } });
  expect([again.status, await again.text()]).toEqual([304, ""]);
  // The door leaves the caching to it, as for a map's picture.
  const door = gateRequest(testAccountRequest(new Request(`http://dezfil.test/api/tables/${table.id}/picture`)));
  expect(door.headers.get("cache-control")).toBeNull();
});

it("answers the kept width that fills the pixels asked for", async () => {
  await made();
  for (const [query, width] of [["", 272], ["?width=1", 272], ["?width=272", 272], ["?width=273", 544], ["?width=4000", 544]] as const) {
    expect(new Uint8Array(await (await get(undefined, { query })).arrayBuffer()), query).toEqual(webpOf(width, tablePictureHeight(width)));
  }
});

it("says that there is none, of a table that has nothing to draw", async () => {
  table = await stored("SELECT 1 AS id");
  const answer = await get();
  expect([answer.status, await answer.json(), answer.headers.get("cache-control")]).toEqual([200, { state: "none" }, "private, no-store"]);
});

it("goes to whoever may read the table now, and to nobody else", async () => {
  testAccountScope(undefined, "reader"); testAccountScope(undefined, "stranger");
  shareProject("test-account", "shared", [["reader", "viewer"]], [table.id]);
  await made();
  const etag = (await get()).headers.get("etag")!;
  const held = { headers: { "if-none-match": etag } };
  expect((await get("reader")).status).toBe(200);
  expect((await get("reader", held)).status).toBe(304);
  for (const request of [{}, held, { name: table.name }]) expect((await get("stranger", request)).status).toBe(404);
  // A picture the reader still holds is no longer confirmed either.
  metadataDb().prepare("DELETE FROM project_people WHERE account_id = 'reader'").run();
  for (const request of [{}, held]) expect((await get("reader", request)).status).toBe(404);
  metadataDb().prepare("INSERT INTO project_people VALUES ('shared', 'reader', 'viewer', '2026-01-01')").run();
  expect((await get("reader")).status).toBe(200);
  unfileDataset("shared", table.id);
  expect((await get("reader", held)).status).toBe(404);
  expect((await get()).status).toBe(200);
});

/** Something happens while a kept picture is read from the disk. */
function whileRead(happens: () => unknown) {
  const read = store.readTablePicture;
  vi.spyOn(store, "readTablePicture").mockImplementationOnce(async (name) => { const bytes = await read(name); await happens(); return bytes; });
}
const run = (sql: string, ...values: unknown[]) => () => { metadataDb().prepare(sql).run(...values); };

describe.each([["its bytes", false], ["that the browser's own still holds", true]])("answering %s", (_, held) => {
  it.each([
    ["the reader left the project", run("DELETE FROM project_people WHERE account_id = 'reader'"), 404],
    ["the table was taken out of the project", () => unfileDataset("shared", table.id), 404],
    ["the table was deleted", () => removeTable(testAccountScope(), table.name), 404],
    ["the reader was signed out", run("DELETE FROM auth_sessions WHERE account_id = 'reader'"), 401],
    ["the reader's account was closed", run("UPDATE accounts SET status = 'deactivated' WHERE id = 'reader'"), 401],
  ] as const)("is refused when %s while the picture was read", async (_, happens, status) => {
    testAccountScope(undefined, "reader");
    shareProject("test-account", "shared", [["reader", "viewer"]], [table.id]);
    await made();
    const etag = (await get("reader")).headers.get("etag")!;
    whileRead(happens);
    const answer = await get("reader", held ? { headers: { "if-none-match": etag } } : {});
    expect([answer.status, answer.headers.get("cache-control")]).toEqual([status, "private, no-store"]);
    expect(await answer.json()).toHaveProperty("error");
  });
});

it("answers that a picture is being made, and not the one of before, when the table changed while it was read", async () => {
  await made();
  const etag = (await get()).headers.get("etag")!, file = table.file;
  for (const held of [false, true]) {
    metadataDb().prepare("UPDATE data_tables SET file = ? WHERE id = ?").run(file, table.id);
    whileRead(run("UPDATE data_tables SET file = 'tables/new.parquet' WHERE id = ?", table.id));
    const answer = await get(undefined, held ? { headers: { "if-none-match": etag } } : {});
    expect([answer.status, await answer.json()]).toEqual([202, { state: "making" }]);
  }
  // Nor is another table's shown that took the name meanwhile.
  const other = await stored("SELECT ST_Point(1, 2) AS geom", { geometryColumn: "geom", geometryType: "POINT" }), { name } = table;
  metadataDb().prepare("UPDATE data_tables SET file = ? WHERE id = ?").run(file, table.id);
  whileRead(() => { run("UPDATE data_tables SET name = 'before' WHERE id = ?", table.id)(); run("UPDATE data_tables SET name = ? WHERE id = ?", name, other.id)(); });
  expect((await get(undefined, { name })).status).toBe(202);
});

it("has nothing made for somebody who lost the table while it was looked for", async () => {
  testAccountScope(undefined, "reader");
  shareProject("test-account", "shared", [["reader", "viewer"]], [table.id]);
  whileRead(run("DELETE FROM project_people WHERE account_id = 'reader'"));
  expect((await get("reader")).status).toBe(404);
  await pictures.drain();
  expect([pictures.heldForTests().wanted, fake.drawn]).toEqual([[], []]);
});

it("makes nothing for a stranger, and none for an absent table", async () => {
  testAccountScope(undefined, "stranger");
  for (const answer of [await get("stranger"), await get(undefined, { name: "nothing" })]) expect(answer.status).toBe(404);
  await pictures.drain();
  expect(pictures.heldForTests().wanted).toEqual([]);
  expect(fake.drawn).toEqual([]);
});

it.each(["?theme=blue", "?width=0", "?width=-1", "?width=1.5", "?width=wide"])("refuses %s", async (query) => {
  const answer = await get(undefined, { query });
  expect([answer.status, (await answer.json()).error.code]).toEqual([400, "invalid_request"]);
});
