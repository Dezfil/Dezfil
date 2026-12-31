import type { Database } from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as metadata from "@/lib/metadata/db";
import { ERROR_CATALOGUE } from "@/lib/api/error-catalogue";
import { readFilingRevisions } from "@/lib/test-support/edit-basis";
import { testAccountRequest, testAccountScope } from "@/lib/test-support/accounts";
import { PATCH as members } from "@/app/api/projects/[id]/members/route";
import { POST as undo } from "@/app/api/projects/[id]/members/undo/route";
import { createApiToken } from "./credentials";
import { requireRequestAuth } from "./http";
import { PERMISSION_REFUSAL } from "./reach";

/**
 * Taking something out of a project answers with a receipt, and Undo sends
 * it back. Pat owns project P, where Ada is an editor and Vi a viewer; Ada
 * owns Q. Ada's map M, workflow W and dataset D are in P, D in Q as well.
 *
 * A receipt goes only to somebody who may file the thing back now, and holds
 * while nothing about its place has changed. It is no permission: whoever
 * undoes is held to the rule for adding, at that moment.
 */
let db: Database;
const now = "2026-01-01T00:00:00.000Z";
const EVERYTHING = { removeMaps: ["M"], removeRecipes: ["W"], removeTables: ["D"] };
beforeEach(() => {
  db = metadata.open(":memory:");
  vi.spyOn(metadata, "metadataDb").mockReturnValue(db);
  for (const id of ["pat", "ada", "vi", "out"]) testAccountScope(db, id);
  db.exec(`INSERT INTO projects (id, name, created_at, updated_at, owner_id) VALUES ('P', 'Survey', '${now}', '${now}', 'pat'), ('Q', 'Ada''s', '${now}', '${now}', 'ada');
    INSERT INTO project_people VALUES ('P', 'ada', 'editor', '${now}'), ('P', 'vi', 'viewer', '${now}');
    INSERT INTO maps (id, name, created_at, updated_at, owner_id, project_id) VALUES ('M', 'Ada map', '${now}', '${now}', 'ada', 'P'), ('PM', 'Pat map', '${now}', '${now}', 'pat', 'P');
    INSERT INTO recipes (id, name, origin, created_at, updated_at, owner_id, project_id) VALUES ('W', 'Ada flow', 'workflow', '${now}', '${now}', 'ada', 'P');
    INSERT INTO data_tables (id, name, format, file, row_count, created_at, owner_id) VALUES ('D', 'roads', 'geoparquet', 'tables/d.parquet', 1, '${now}', 'ada');
    INSERT INTO project_datasets VALUES ('P', 'D', '${now}'), ('Q', 'D', '${now}');`);
});
afterEach(() => { vi.restoreAllMocks(); db.close(); });

type Receipt = { kind: string; id: string; receipt: string };
type Answer = { status: number; body: Record<string, unknown> & { undo: Receipt[] } };
async function send(handler: typeof undo, method: string, account: string, path: string, id: string, body: unknown, kind = "session"): Promise<Answer> {
  const request = testAccountRequest(new Request(`http://instance.test${path}`, { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) }), db, account);
  if (kind === "token") {
    const token = createApiToken(requireRequestAuth(request, db), "Undo", db);
    request.headers.delete("cookie"); request.headers.set("authorization", `Bearer ${token.secret}`);
  }
  const response = await handler(request, { params: Promise.resolve({ id }) });
  return { status: response.status, body: await response.json() };
}
const file = (account: string, change: Record<string, string[]>, project = "P", kind?: string) =>
  send(members, "PATCH", account, `/api/projects/${project}/members`, project, { ...change, expectedRevisions: readFilingRevisions(change, db) }, kind);
const back = (account: string, receipt: unknown, project = "P", kind?: string) =>
  send(undo, "POST", account, `/api/projects/${project}/members/undo`, project, { receipt }, kind);
async function takenOut(account = "ada", change: Record<string, string[]> = EVERYTHING, project = "P") {
  const answer = await file(account, change, project);
  expect(answer.status).toBe(200);
  return answer.body.undo;
}
const receiptOf = (receipts: Receipt[], id: string) => receipts.find((entry) => entry.id === id)!.receipt;
const places = () => ({
  maps: db.prepare("SELECT id, project_id AS project, owner_id AS owner FROM maps ORDER BY id").all(),
  workflows: db.prepare("SELECT id, project_id AS project, owner_id AS owner FROM recipes ORDER BY id").all(),
  datasets: db.prepare("SELECT project_id AS project, table_id AS id FROM project_datasets ORDER BY 1, 2").all(),
});
const revisionOf = (table: "maps" | "recipes", id: string) => (db.prepare(`SELECT edit_revision AS revision FROM ${table} WHERE id = ?`).get(id) as { revision: string }).revision;
const NO_LONGER = { status: 409, body: { error: { code: "undo_unavailable", message: ERROR_CATALOGUE.undo_unavailable } } };
const FORBIDDEN = { status: 403, body: { error: { code: "forbidden", message: PERMISSION_REFUSAL } } };
const ABSENT = { status: 404, body: { error: { code: "not_found", message: ERROR_CATALOGUE.not_found } } };
/** Everything the store holds, but for the sign-in each request makes. */
const everyRow = () => Object.fromEntries((db.prepare("SELECT name FROM sqlite_schema WHERE type = 'table' AND name NOT IN ('auth_sessions', 'auth_tokens')").all() as { name: string }[])
  .map(({ name }) => [name, db.prepare(`SELECT * FROM "${name}"`).all()]));
async function refused(answer: () => Promise<Answer>, expected: unknown) {
  const before = everyRow();
  expect(await answer()).toEqual(expected);
  expect(everyRow()).toEqual(before);
}

describe("a removal's receipt", () => {
  it.each(["session", "token"])("brings a map, a workflow and a dataset back where they were, over a %s", async (kind) => {
    const before = places();
    const answer = await file("ada", EVERYTHING, "P", kind);
    expect(answer.status).toBe(200);
    expect(answer.body.undo.map(({ kind, id }) => [kind, id])).toEqual([["map", "M"], ["workflow", "W"], ["dataset", "D"]]);
    expect(places()).not.toEqual(before);
    for (const { kind: thing, id, receipt } of answer.body.undo) {
      const restored = await back("ada", receipt, "P", kind);
      expect(restored).toEqual({ status: 200, body: { kind: thing, id, projectId: "P",
        revisions: thing === "dataset" ? [] : [{ kind: thing, id, editRevision: revisionOf(thing === "map" ? "maps" : "recipes", id) }] } });
    }
    expect(places()).toEqual(before);
  });

  it("holds over an edit of the map, whose revision is another by then", async () => {
    const receipts = await takenOut();
    db.exec("UPDATE maps SET name = 'Renamed', edit_revision = 'ffffffffffffffffffffffffffffffff' WHERE id = 'M'");
    expect((await back("ada", receiptOf(receipts, "M"))).status).toBe(200);
    expect(db.prepare("SELECT name, project_id AS project FROM maps WHERE id = 'M'").get()).toEqual({ name: "Renamed", project: "P" });
  });

  it("answers a second press as the first and changes nothing", async () => {
    for (const { receipt } of await takenOut()) {
      const first = await back("ada", receipt);
      const before = everyRow();
      expect(await back("ada", receipt)).toEqual(first);
      expect(everyRow()).toEqual(before);
    }
  });

  it("is given only for what was taken out by this change, and to nobody who may not add it", async () => {
    expect((await file("ada", { addTables: ["D"] })).body.undo).toEqual([]);
    // Pat's own map comes back by Pat's hand; Ada's things only by Ada's.
    expect((await takenOut("pat", { removeMaps: ["M", "PM"], removeRecipes: ["W"], removeTables: ["D"] })).map(({ id }) => id)).toEqual(["PM"]);
    expect(await takenOut("ada", { removeMaps: ["M"], removeTables: ["D"] })).toEqual([]);
  });

  it("is not given to an owner who left the project", async () => {
    db.prepare("DELETE FROM project_people WHERE account_id = 'ada'").run();
    expect(await takenOut()).toEqual([]);
    expect(places().maps).toContainEqual({ id: "M", project: null, owner: "ada" });
  });
});

describe("a late Undo", () => {
  it("is refused once the map or workflow was moved, a move there and back included", async () => {
    const receipts = await takenOut();
    await file("ada", { addMaps: ["M"], addRecipes: ["W"] }, "Q");
    for (const id of ["M", "W"]) await refused(() => back("ada", receiptOf(receipts, id)), NO_LONGER);
    await file("ada", { removeMaps: ["M"], removeRecipes: ["W"] }, "Q");
    for (const id of ["M", "W"]) await refused(() => back("ada", receiptOf(receipts, id)), NO_LONGER);
  });

  it("never moves a map or workflow out of another project, whatever count the receipt is made to say", async () => {
    const receipts = await takenOut();
    await file("ada", { addMaps: ["M"], addRecipes: ["W"] }, "Q");
    for (const id of ["M", "W"]) for (const more of [-1, 0, 1, 2]) {
      const [kind, thing, project, changes] = JSON.parse(Buffer.from(receiptOf(receipts, id), "base64url").toString("utf8")) as [string, string, string, number];
      const made = Buffer.from(JSON.stringify([kind, thing, project, changes + more])).toString("base64url");
      await refused(() => back("ada", made), NO_LONGER);
    }
    expect(places().maps).toContainEqual({ id: "M", project: "Q", owner: "ada" });
  });

  it("is refused once the dataset went back and out again, and does not mind its other projects", async () => {
    const [first] = await takenOut("ada", { removeTables: ["D"] });
    await file("ada", { removeTables: ["D"] }, "Q");
    expect((await back("ada", first.receipt)).status).toBe(200);
    const [second] = await takenOut("ada", { removeTables: ["D"] });
    await refused(() => back("ada", first.receipt), NO_LONGER);
    expect((await back("ada", second.receipt)).status).toBe(200);
  });

  it("is held to the rule for adding as it stands then", async () => {
    const receipts = await takenOut();
    const receipt = receiptOf(receipts, "M");
    // A receipt is no permission: Pat owns the project and not the map.
    await refused(() => back("pat", receiptOf(receipts, "D")), ABSENT);
    await refused(() => back("out", receipt), ABSENT);
    db.prepare("UPDATE project_people SET role = 'viewer' WHERE account_id = 'ada'").run();
    await refused(() => back("ada", receipt), FORBIDDEN);
    db.prepare("UPDATE project_people SET role = 'editor' WHERE account_id = 'ada'").run();
    db.prepare("UPDATE accounts SET status = 'deactivated' WHERE id = 'pat'").run();
    await refused(() => back("ada", receipt), FORBIDDEN);
    db.prepare("UPDATE accounts SET status = 'active' WHERE id = 'pat'").run();
    db.prepare("DELETE FROM project_people WHERE account_id = 'ada'").run();
    await refused(() => back("ada", receipt), ABSENT);
    db.prepare("INSERT INTO project_people VALUES ('P', 'ada', 'editor', ?)").run(now);
    expect((await back("ada", receipt)).status).toBe(200);
  });

  it("is refused for a project or a thing that is gone", async () => {
    const receipts = await takenOut();
    db.prepare("DELETE FROM recipes WHERE id = 'W'").run();
    await refused(() => back("ada", receiptOf(receipts, "W")), ABSENT);
    db.prepare("DELETE FROM projects WHERE id = 'P'").run();
    await refused(() => back("ada", receiptOf(receipts, "M")), ABSENT);
  });

  it("takes nothing that is no receipt of this project", async () => {
    const receipts = await takenOut();
    for (const [receipt, project] of [["M", "P"], [undefined, "P"], [receiptOf(receipts, "M"), "Q"]] as const) {
      const answer = await back("ada", receipt, project);
      expect([answer.status, (answer.body as { error?: { code: string } }).error?.code]).toEqual([400, "invalid_request"]);
    }
    expect(places().maps).toContainEqual({ id: "M", project: null, owner: "ada" });
  });
});
