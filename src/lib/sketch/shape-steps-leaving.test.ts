import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { acceptAccountDeletion, finishAccountDeletion } from "@/lib/auth/account-deletion";
import { authenticateSession, issueSession } from "@/lib/auth/credentials";
import { getAccount } from "@/lib/metadata/accounts";
import { metadataDb } from "@/lib/metadata/db";
import { testAccountScope } from "@/lib/test-support/accounts";
import { drawnMap, point, square, type DrawnMap } from "@/lib/test-support/drawn-map";

/**
 * A drawn table takes the steps of its shapes along when it goes, from
 * whatever map holds them, and nothing else of that map. Ada's map here has
 * her own shapes and renames beside the ones Bob drew.
 */

let on: DrawnMap;
beforeEach(async () => { on = await drawnMap(); });
afterEach(async () => { vi.restoreAllMocks(); await on.close(); });

/** The map as its owner has it: the row, its layers and every step. */
const adas = () => ({
  map: metadataDb().prepare("SELECT * FROM maps WHERE id = ?").get(on.mapId) as Record<string, unknown>,
  layers: metadataDb().prepare("SELECT * FROM layers WHERE map_id = ? ORDER BY id").all(on.mapId) as { id: string }[],
  steps: on.steps(),
});

async function seed() {
  await on.rename("ada", "First name");
  const hers = (await on.draw("ada", square(10))).body;
  const his = (await on.draw("bob", point(13.1234598761))).body;
  await on.rename("ada", "Second name");
  await on.add("bob", his.table, point(13.1234598762));
  await on.add("ada", hers.table, point(11));
  await on.erase("bob", his.table, his.featureId);
  const before = adas();
  expect(before.steps.map(({ author, scope, op }) => `${author} ${scope} ${op}`)).toEqual([
    "ada map update", "ada shape add", "bob shape add", "ada map update", "bob shape add", "ada shape add", "bob shape delete"]);
  expect(before.steps.filter(({ table }) => table === his.tableId)).toHaveLength(3);
  return { hers, his, before };
}

/** What is left can still be taken back, over the places the steps left. */
async function takesBackTheRest(shapeOf: string) {
  expect((await on.replay("ada", "undo")).status).toBe(200);
  expect(await on.shapes("ada", shapeOf)).toHaveLength(1);
  expect((await on.replay("ada", "undo")).body).toMatchObject({ name: "First name" });
}

it.each(["the drawing", "the dataset"])("deleting %s takes its shapes' steps from another person's map, and nothing else of it", async (road) => {
  const { hers, his, before } = await seed();
  const [load, status] = road === "the drawing" ? [on.route.sketch, 200] : [on.route.table, 204];
  expect((await on.call("bob", load, { name: his.table }, "DELETE")).status).toBe(status);
  expect(on.table(his.tableId)).toBeUndefined();
  expect(adas()).toEqual({ ...before, steps: before.steps.filter(({ table }) => table !== his.tableId) });
  await takesBackTheRest(hers.table);
});

it("deleting the drawn layer takes its shapes' steps along, whoever deletes it", async () => {
  const { hers, his, before } = await seed();
  expect((await on.removeLayer("ada", his.layerId)).status).toBe(200);
  const rest = before.steps.filter(({ table }) => table !== his.tableId);
  // Bob's dataset stays his, and taking the layer off can be undone.
  expect(on.table(his.tableId)).toBeDefined();
  expect(on.steps().slice(0, -1)).toEqual(rest);
  expect(on.steps().at(-1)).toMatchObject({ scope: "layer", op: "delete", target: his.layerId });
  expect((await on.replay("ada", "undo")).status).toBe(200);
  expect(adas().layers).toEqual(before.layers);
  await takesBackTheRest(hers.table);
});

it("deleting the drawn layer by its drawer takes the table and the steps", async () => {
  const { hers, his, before } = await seed();
  expect((await on.removeLayer("bob", his.layerId)).status).toBe(200);
  expect(on.table(his.tableId)).toBeUndefined();
  expect(on.steps()).toEqual(before.steps.filter(({ table }) => table !== his.tableId));
  await takesBackTheRest(hers.table);
});

it("deleting the drawer's account leaves no form of their shapes behind, in the store or in its files", async () => {
  const { hers, his, before } = await seed();
  metadataDb().prepare("UPDATE accounts SET is_admin = 1 WHERE id = 'ada'").run();
  metadataDb().prepare("UPDATE accounts SET status = 'deactivated', last_sign_in_at = 'time' WHERE id = 'bob'").run();
  const files = () => ["metadata.sqlite", "metadata.sqlite-wal"].map((name) => path.join(on.directory, name))
    .filter((file) => existsSync(file)).map((file) => readFileSync(file).toString("latin1")).join("");
  expect(files()).toContain("13.123459876");
  testAccountScope(undefined, "ada");
  const actor = authenticateSession(issueSession(getAccount("ada")!, metadataDb(), Date.now()).secret)!;
  const accepted = acceptAccountDeletion(actor, "bob", () => {});
  expect(await finishAccountDeletion(actor, accepted.id)).toEqual({ id: accepted.id, state: "completed" });
  expect(on.table(his.tableId)).toBeUndefined();
  expect(adas()).toEqual({ ...before, steps: before.steps.filter(({ table }) => table !== his.tableId) });
  expect(files()).not.toContain("13.123459876");
  await takesBackTheRest(hers.table);
});
