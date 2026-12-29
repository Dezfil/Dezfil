import { afterEach, beforeEach, expect, it } from "vitest";
import { erasureInventory } from "@/lib/auth/account-erasure-inventory";
import { purgeRetainedStores } from "@/lib/auth/account-deletion-admission";
import { metadataDb } from "@/lib/metadata/db";
import { insertTable } from "@/lib/metadata/tables";
import { testAccountScope } from "@/lib/test-support/accounts";
import { cleanupGeometryTest, setupGeometryTest, stored } from "@/lib/test-support/geometry";
import { tablePictureBrowser } from "@/lib/test-support/table-pictures";
import { proveErasure } from "../../../test-support/account-erasure-proof";
import { issueTablePass, revokeTablePass, tablePassesForTests } from "./pass";
import { TablePictures, tablePictures } from "./service";

let dir: string;
beforeEach(async () => { dir = await setupGeometryTest(); });
afterEach(async () => { await cleanupGeometryTest(dir); });
const geometry = { geometryColumn: "geom", geometryType: "POINT" };

it("drains the picture being made, with its pass, and forgets what is wanted and what will not come", async () => {
  const control = testAccountScope(undefined, "control");
  const fake = tablePictureBrowser(), service = new TablePictures({ baseUrl: "http://fixture.test", available: () => true, mapsDue: () => false, driver: fake.driver });
  const table = async (at: number) => stored(`SELECT ST_Point(${at}, 1) AS geom`, geometry);
  const empty = await stored("SELECT ST_Point(1, 2) AS geom WHERE false", geometry);
  await service.read(empty, "test-account", "light", 272); await service.drain();
  fake.hold();
  const target = await table(1), waiting = await table(2), theirs = { ...target, id: "theirs", name: "theirs", file: "tables/theirs.parquet" };
  insertTable(control, theirs);
  await service.read(target, "test-account", "light", 272);
  while (!fake.drawn.length) await new Promise((resolve) => setTimeout(resolve, 5));
  await service.read(waiting, "test-account", "light", 272); await service.read(theirs, "control", "light", 272);
  const work = "memory:table-picture-work", passes = "memory:table-picture-passes";
  const accounts = () => ({ store: "table:accounts", entries: (metadataDb().prepare("SELECT id FROM accounts WHERE id = 'control'").all() as { id: string }[]).map((row) => row.id) });
  const probes = {
    [work]: { populate() {}, dispose() {}, observe() {
      const { wanted, setbacks } = service.heldForTests(), held = [...wanted, ...setbacks];
      return { target: held.filter((name) => !name.includes(theirs.id)), control: held.filter((name) => name.includes(theirs.id)), outsideControl: accounts() };
    } },
    [passes]: { populate() {}, dispose() {}, observe() {
      const held = tablePassesForTests();
      return { target: held.filter((id) => id === target.id), control: held.filter((id) => id === theirs.id) };
    } },
  };
  const stores = { [work]: erasureInventory.stores[work], [passes]: erasureInventory.stores[passes] };
  expect(probes[work].observe().target).toHaveLength(3);
  // Another owner's attempt, under way in the same moment.
  const other = issueTablePass({ ...theirs, ownerId: "control" }, Date.now() + 60_000);
  expect(tablePassesForTests()).toEqual([target.id, theirs.id]);
  let drained = false; const draining = service.drain().then(() => { drained = true; });
  await new Promise((resolve) => setTimeout(resolve, 20)); expect(drained).toBe(false);
  await proveErasure({ ...erasureInventory, stores }, probes, async () => {
    metadataDb().prepare("UPDATE accounts SET status = 'deleting' WHERE id = 'test-account'").run();
    fake.release(); await draining; expect(service.busy).toBe(false); service.clear();
  });
  revokeTablePass(other);
});

it("stands among the stores that an account's deletion empties", async () => {
  const service = tablePictures();
  expect(tablePictures()).toBe(service);
  const table = await stored("SELECT ST_Point(1, 2) AS geom WHERE false", geometry);
  // Wanted or known to have none: something of it is held either way.
  Object.assign(service, { options: { ...service["options"], available: () => true, mapsDue: () => true } });
  await service.read(table, "test-account", "light", 272);
  expect(service.heldForTests().wanted).toHaveLength(1);
  await purgeRetainedStores();
  expect(service.heldForTests()).toMatchObject({ wanted: [], setbacks: [] });
});
