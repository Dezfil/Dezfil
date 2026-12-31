import { createHash, randomUUID } from "node:crypto";
import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildOpenApiDocument } from "@/lib/api/openapi";
import { ERROR_CATALOGUE } from "@/lib/api/error-catalogue";
import { assistantRuns } from "@/lib/assistant/runs";
import { pendingActions } from "@/lib/assistant/pending";
import type { ModelProvider } from "@/lib/assistant/provider";
import { stubProvider } from "@/lib/assistant/providers/stub";
import { askingPerson, callsTools, says } from "@/lib/assistant/testing/asking-person";
import { dispatchAssistantTestRoute } from "@/lib/assistant/testing/route-dispatch";
import { resetQueryInstance } from "@/lib/duckdb";
import { ingestFile } from "@/lib/ingest/ingest";
import { createLayer } from "@/lib/layer-service";
import { createMap } from "@/lib/map-service";
import { closeMetadataDb, metadataDb } from "@/lib/metadata/db";
import type { MemberChange } from "@/lib/metadata/projects";
import { removeStep } from "@/lib/metadata/owned-recipes";
import { addStep, createRecipe } from "@/lib/metadata/recipes";
import { readDocumentRevision } from "@/lib/metadata/revisions";
import { fileRecipe } from "@/lib/metadata/projects";
import { publishMap, resetPublishCache } from "@/lib/publish/publish-service";
import { createSketch } from "@/lib/sketch/store";
import { testAccountRequest, testAccountScope } from "@/lib/test-support/accounts";
import { readFilingRevisions } from "@/lib/test-support/edit-basis";
import { fileDataset, shareProject, unfileDataset } from "@/lib/test-support/sharing";
import { publishPictureFixture } from "@/lib/test-support/picture-fixture";
import { privateTileAccess } from "@/lib/tiles/access";
import { ensureTiles, resetTileBuilds, tileBuildsSettled } from "@/lib/tiles/build";
import { createApiToken } from "./credentials";
import { requireRequestAuth } from "./http";
import { PERMISSION_REFUSAL } from "./reach";
import type { AccountScope } from "./scope";

/**
 * What a removal from a project ends, and what it leaves, through the routes.
 *
 * Pat owns project P. Ada, an editor there, filed her map M, her workflow W
 * and her dataset `roads` in it, and `roads` in her own project Q as well. Bob
 * is an editor and Vic a viewer of P; Cyd is a viewer of both; Adm is an
 * admin of the instance and belongs to nothing.
 *
 * Somebody who reached a thing through P alone is answered, on every road the
 * API has to it, as for a thing that never existed. The whole answers are
 * compared: a word that is not in one says nothing about the rest of it.
 */
const factory = vi.hoisted(() => ({ provider: null as ModelProvider | null }));
vi.mock("@/lib/assistant/factory", () => ({ createProvider: () => factory.provider }));

const initialDir = process.env.DEZFIL_DATA_DIR!, origin = "http://127.0.0.1:3218";
let directory: string, scopes: Record<string, AccountScope>;
let M: string, L: string, W: string, S: string, D: string;
const db = () => metadataDb();

beforeEach(async () => {
  directory = await mkdtemp(path.join(initialDir, "filing-removal-reach-"));
  vi.stubEnv("DEZFIL_DATA_DIR", directory); vi.stubEnv("PORT", "3218"); vi.stubEnv("ANTHROPIC_API_KEY", "fixture-never-sent");
  closeMetadataDb(); resetQueryInstance(); resetPublishCache(); resetTileBuilds(); assistantRuns.resetForTests(); pendingActions.resetForTests();
  scopes = Object.fromEntries(["pat", "ada", "bob", "vic", "cyd", "adm"].map((id) => [id, testAccountScope(undefined, id)]));
  db().prepare("UPDATE accounts SET is_admin = 1 WHERE id = 'adm'").run();
  const file = path.join(directory, "roads.csv");
  await writeFile(file, "sentinel,lon,lat\nada roads,1,2\n");
  D = (await ingestFile(scopes.ada, file, "roads.csv")).id;
  shareProject("pat", "P", [["ada", "editor"], ["bob", "editor"], ["vic", "viewer"], ["cyd", "viewer"]], [D]);
  shareProject("ada", "Q", [["cyd", "viewer"]], [D]);
  M = createMap(scopes.ada, "Survey", "P").id;
  L = (await createLayer(scopes.ada, M, { name: "Roads", sql: "SELECT * FROM roads" }, { expectedRevision: readDocumentRevision({ kind: "map", id: M })?.editRevision })).id;
  W = createRecipe(scopes.ada, "Cleaning").id;
  fileRecipe(W, "P");
  S = addStep(W, { operation: "sql_step", parameters: { sql: "SELECT * FROM roads", name: "cleaned" } }).id;
  // One step was removed before, and can be brought back.
  const gone = addStep(W, { operation: "sql_step", parameters: { sql: "SELECT 1 AS n", name: "dropped" } }).id;
  removeStep(scopes.bob, gone, undefined, { expectedRevision: readDocumentRevision({ kind: "workflow", id: W })!.editRevision });
  expect(db().prepare("SELECT id FROM removed_steps").all()).toEqual([{ id: gone }]);
  vi.stubGlobal("fetch", (input: RequestInfo | URL, init?: RequestInit) =>
    dispatchAssistantTestRoute(input instanceof Request ? input : new Request(String(input), init)));
});
afterEach(async () => {
  await tileBuildsSettled();
  vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.unstubAllEnvs();
  closeMetadataDb(); resetQueryInstance(); resetPublishCache(); resetTileBuilds();
  await rm(directory, { recursive: true, force: true });
});

type Way = "session" | "token";
const WAYS: Way[] = ["session", "token"];
interface Answer { status: number; type: string | null; caching: string | null; body: unknown }
async function call(account: string | null, method: string, address: string, body?: unknown, way: Way = "session"): Promise<Answer> {
  let request = new Request(origin + address, { method, ...(body === undefined ? {} : { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }) });
  if (account) {
    request = testAccountRequest(request, undefined, account);
    if (way === "token") {
      const { secret } = createApiToken(requireRequestAuth(request), "Removal");
      request.headers.delete("cookie"); request.headers.set("authorization", `Bearer ${secret}`);
    }
  }
  const response = await dispatchAssistantTestRoute(request);
  const type = response.headers.get("content-type"), text = await response.text();
  return { status: response.status, type, caching: response.headers.get("cache-control"), body: type?.includes("json") && text ? JSON.parse(text) : text };
}

type Kind = "map" | "workflow" | "dataset";
const KINDS: Kind[] = ["map", "workflow", "dataset"];
const REMOVED = { map: "removeMaps", workflow: "removeRecipes", dataset: "removeTables" } as const;
const tableFile = () => (db().prepare("SELECT file FROM data_tables WHERE id = ?").get(D) as { file: string }).file;
const idOf = (kind: Kind) => ({ map: M, workflow: W, dataset: D })[kind];
const removal = (kind: Kind): MemberChange => ({ [REMOVED[kind]]: [idOf(kind)] });
const takeOut = (account: string, kind: Kind, way: Way = "session") =>
  call(account, "PATCH", "/api/projects/P/members", { ...removal(kind), expectedRevisions: readFilingRevisions(removal(kind)) }, way);

/** Every table of the store, each row under its identity, but for the
 * sign-ins that asking makes. */
function store() {
  const names = db().prepare("SELECT name FROM sqlite_schema WHERE type = 'table' AND name NOT LIKE 'auth_%' ORDER BY 1").all() as { name: string }[];
  return Object.fromEntries(names.map(({ name }) => [name, db().prepare(`SELECT * FROM "${name}"`).all() as Record<string, unknown>[]]));
}
/** What the data folder holds, by content. */
async function files() {
  const entries = await readdir(path.join(directory, "tables"), { withFileTypes: true });
  return Object.fromEntries(await Promise.all(entries.filter((entry) => entry.isFile()).map(async ({ name }) =>
    [name, createHash("sha256").update(await readFile(path.join(directory, "tables", name))).digest("hex")] as const)));
}

describe("who may take something out", () => {
  const may: [who: string, account: string, before: () => void][] = [
    ["its owner", "ada", () => {}],
    ["its owner after leaving the project", "ada", () => { db().prepare("DELETE FROM project_people WHERE project_id = 'P' AND account_id = 'ada'").run(); }],
    ["the project's owner", "pat", () => {}],
  ];
  describe.each(may)("%s", (who, account, before) => {
    it.each(KINDS.flatMap((kind) => WAYS.map((way) => [kind, way] as const)))("takes out a %s over a %s, which changes its place and nothing else", async (kind, way) => {
      before();
      const was = store(), held = await files();
      const answer = await takeOut(account, kind, way), revision = kind === "dataset" ? null : { kind, id: idOf(kind), editRevision: readDocumentRevision({ kind, id: idOf(kind) })!.editRevision };
      // What is left in the project to somebody who is in it, the new mark of a
      // document that is one's own, and a way back to who may still file there.
      const own = account === "ada", left = await call(account, "GET", "/api/projects/P/members", undefined, way);
      expect(answer).toEqual({ status: 200, type: "application/json", caching: null, body: {
        ...(left.status === 200 ? left.body as object : { maps: [], recipes: [], tables: [] }),
        revisions: own && revision ? [revision] : [], undo: own && left.status === 200 ? [{ kind, id: idOf(kind), receipt: expect.any(String) }] : [],
      } });
      expect(left.status).toBe(who === "its owner after leaving the project" ? 404 : 200);
      const is = store();
      // The project's own date of the last change moves with it.
      was.projects.find((row) => row.id === "P")!.updated_at = is.projects.find((row) => row.id === "P")!.updated_at;
      if (kind === "dataset") {
        expect(is.project_datasets).toEqual(was.project_datasets.filter((row) => !(row.project_id === "P" && row.table_id === D)));
        expect(is.project_datasets.map((row) => row.project_id)).toEqual(["Q"]);
        expect({ ...is, project_datasets: 0, dataset_filing_changes: 0 }).toEqual({ ...was, project_datasets: 0, dataset_filing_changes: 0 });
      } else {
        const table = kind === "map" ? "maps" : "recipes", id = idOf(kind);
        const { editRevision } = readDocumentRevision({ kind, id })!;
        const row = was[table].find((entry) => entry.id === id)!;
        // The place, its count, and the mark every change of a document leaves.
        const moved = is[table].find((entry) => entry.id === id)!;
        expect(moved).toEqual({ ...row, project_id: null, filing_changes: Number(row.filing_changes) + 1, edit_revision: editRevision,
          last_changed_at: moved.last_changed_at, last_changed_by: account, ...(kind === "workflow" ? { left_project_id: "P" } : {}) });
        expect({ ...is, [table]: 0 }).toEqual({ ...was, [table]: 0 });
      }
      expect(await files()).toEqual(held);
    });
  });

  it.each([["an editor", "bob", 403], ["a viewer", "vic", 403], ["an admin", "adm", 404]] as const)("%s may not, and nothing changes", async (_who, account, status) => {
    const refusal = status === 403 ? { code: "forbidden", message: PERMISSION_REFUSAL } : { code: "not_found", message: ERROR_CATALOGUE.not_found };
    for (const kind of KINDS) for (const way of WAYS) {
      const was = store();
      expect(await takeOut(account, kind, way), `${kind} ${way}`).toMatchObject({ status, body: { error: refusal } });
      expect(store()).toEqual(was);
    }
  });
});

/** Every operation the API documents on a map and its layers, a workflow and
 * its steps, or a dataset, with the identifiers filled in. */
function roads(kind: Kind, ids: { thing: string; part: string }) {
  const prefixes = { map: ["/api/maps/{id}", "/api/layers/{id}"], workflow: ["/api/recipes/{id}"], dataset: ["/api/tables/{name}", "/api/sketches/{name}"] }[kind];
  const paths = buildOpenApiDocument().paths as Record<string, Record<string, unknown>>;
  const fill: Record<string, string> = { stepId: ids.part, runId: "no-run", field: "sentinel", format: "csv", featureId: "1", z: "0", x: "0", y: "0", name: ids.thing };
  return Object.entries(paths).filter(([address]) => prefixes.some((prefix) => address === prefix || address.startsWith(`${prefix}/`)))
    .flatMap(([address, operations]) => Object.keys(operations).filter((method) => ["get", "post", "put", "patch", "delete"].includes(method)).map((method) => ({
      road: `${method.toUpperCase()} ${address}`,
      method: method.toUpperCase(),
      address: address.replace(/\{(\w+)\}/g, (_, key: string) => encodeURIComponent(key === "id" ? (address.startsWith("/api/layers/") ? ids.part : ids.thing) : fill[key])),
    })));
}
const ask = (account: string, { method, address }: { method: string; address: string }, way: Way) => call(account, method, address, method === "GET" ? undefined : {}, way);

describe("somebody who reached it through this project alone", () => {
  it.each(KINDS)("is answered on every road to the %s as for one that never existed", async (kind) => {
    const partOf = { map: L, workflow: S, dataset: D }[kind];
    // By identifier, and a dataset by its address as well.
    const named = [{ thing: idOf(kind), part: partOf }, ...(kind === "dataset" ? [{ thing: "ada.roads", part: "ada.roads" }] : [])];
    const neverNamed = [{ thing: randomUUID(), part: randomUUID() }, { thing: "ada.never", part: "ada.never" }];

    // While it is in the project he reads it: the roads below do lead to it.
    const read = roads(kind, named[0]).filter(({ method }) => method === "GET");
    const open = [];
    for (const road of read) if ((await ask("bob", road, "session")).status === 200) open.push(road.road);
    expect(open).toEqual(expect.arrayContaining({
      map: ["GET /api/maps/{id}", "GET /api/maps/{id}/layers", "GET /api/maps/{id}/history", "GET /api/maps/{id}/preview", "GET /api/layers/{id}", "GET /api/layers/{id}/render", "GET /api/layers/{id}/export/{format}"],
      workflow: ["GET /api/recipes/{id}", "GET /api/recipes/{id}/runs", "GET /api/recipes/{id}/layout", "GET /api/recipes/{id}/steps/{stepId}"],
      dataset: ["GET /api/tables/{name}", "GET /api/tables/{name}/features", "GET /api/tables/{name}/export"],
    }[kind]));

    expect((await takeOut("ada", kind)).status).toBe(200);

    for (const [i, ids] of named.entries()) for (const way of WAYS) {
      const there = roads(kind, ids), nowhere = roads(kind, neverNamed[i]);
      expect(there.length).toBeGreaterThan(kind === "dataset" ? 10 : 15);
      for (const [j, road] of there.entries()) {
        const plain = (answer: Answer, of: typeof ids) => JSON.parse(JSON.stringify(answer).replaceAll(of.thing, "<thing>").replaceAll(of.part, "<part>").replaceAll(of.thing.split(".")[1] ?? of.thing, "<thing>")) as Answer;
        const answer = await ask("bob", road, way);
        expect(plain(answer, ids), `${road.road} ${way}`).toEqual(plain(await ask("bob", nowhere[j], way), neverNamed[i]));
        expect(answer.status, `${road.road} ${way}`).toBeGreaterThanOrEqual(400);
      }
    }
  }, 120_000);

  it("is sent nothing of what was made of it before: its picture, its tiles, a search in it, a run and a drawing", async () => {
    await publishPictureFixture(scopes.ada, M, Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from("roads")]));
    ensureTiles(privateTileAccess(scopes.ada, L), { layerId: L, sql: "SELECT sentinel, geometry FROM roads UNION ALL SELECT sentinel, ST_Point(3, 4) FROM roads", filters: [], geometryColumn: "geometry", columns: ["sentinel"], projection: "", inputs: { catalogue: false, datasets: [{ id: D, file: tableFile() }] } });
    await tileBuildsSettled();
    db().prepare("INSERT INTO cascade_runs (id, recipe_id, kind, outcome, started_at, finished_at, initiator_id) VALUES ('RUN', ?, 'run_all', 'completed', 'time', 'time', 'ada')").run(W);
    const drawn = await createSketch(scopes.ada, M, { kind: "point", geometry: { type: "Point", coordinates: [1, 2] } }, { expectedRevision: readDocumentRevision({ kind: "map", id: M })?.editRevision });
    const sketch = drawn.table.id;

    const never = randomUUID();
    const kept: [road: string, of: (thing: string) => string][] = [
      ["the picture", (id) => `/api/maps/${id}/thumbnail`],
      ["a search in it", (id) => `/api/maps/${id}/search?q=ada`],
      ["a tile", (id) => `/api/layers/${id}/tiles/0/0/0`],
      ["a run", (id) => `/api/recipes/${id}/runs/RUN`],
      ["a drawing's shapes", (id) => `/api/sketches/${id}/features`],
    ];
    const thing: Record<string, string> = { "the picture": M, "a search in it": M, "a tile": L, "a run": W, "a drawing's shapes": sketch };
    for (const [road, of] of kept) for (const way of WAYS) expect((await call("bob", "GET", of(thing[road]), undefined, way)).status, `${road} ${way}`).toBe(200);
    for (const kind of KINDS) await takeOut("ada", kind);
    await call("ada", "PATCH", "/api/projects/P/members", { removeTables: [sketch] });
    for (const [road, of] of kept) for (const way of WAYS) {
      const plain = (answer: Answer, id: string) => JSON.parse(JSON.stringify(answer).replaceAll(id, "<id>")) as Answer;
      const answer = await call("bob", "GET", of(thing[road]), undefined, way);
      expect(answer.status, `${road} ${way}`).toBe(404);
      expect(plain(answer, thing[road]), `${road} ${way}`).toEqual(plain(await call("bob", "GET", of(never), undefined, way), never));
    }
    // Nor does a change of the drawing, asked for as the page asks for it.
    const shape = { feature: { kind: "point", geometry: { type: "Point", coordinates: [3, 4] } } }, moved = { vertexIndex: 0, position: [3, 4] };
    for (const [method, tail, body] of [["POST", "features", shape], ["PATCH", `features/${drawn.featureId}`, moved], ["DELETE", `features/${drawn.featureId}`, undefined]] as const) {
      const [there, nowhere] = [await call("bob", method, `/api/sketches/${sketch}/${tail}`, body), await call("bob", method, `/api/sketches/${never}/${tail}`, body)];
      expect(there.status, method).toBe(404);
      expect(JSON.stringify(there).replaceAll(sketch, "<id>"), method).toBe(JSON.stringify(nowhere).replaceAll(never, "<id>"));
    }
  }, 120_000);

  it("finds it in no list, no count and no new export, and nothing else is missing", async () => {
    const lists = ["/api/maps", "/api/recipes", "/api/tables", "/api/catalogue/tables", "/api/projects", "/api/projects/P", "/api/projects/P/members"];
    const all = async () => Object.fromEntries(await Promise.all(lists.map(async (address) => [address, (await call("vic", "GET", address)).body])));
    // What Vic would read had these three never been filed in P.
    for (const kind of KINDS) expect((await takeOut("pat", kind)).status).toBe(200);
    const after = await all();
    expect(after["/api/maps"]).toEqual([]);
    expect(after["/api/recipes"]).toEqual({ recipes: [] });
    expect(after["/api/tables"]).toEqual([]);
    expect(after["/api/catalogue/tables"]).toMatchObject({ tables: [], total: 0 });
    expect(after["/api/projects/P/members"]).toEqual({ maps: [], recipes: [], tables: [] });
    shareProject("pat", "E", [["vic", "viewer"]]);
    const empty = (await call("vic", "GET", "/api/projects/E")).body as Record<string, unknown>, p = after["/api/projects/P"] as Record<string, unknown>;
    expect({ ...p, id: 0, name: 0, createdAt: 0, updatedAt: 0, people: 0 }).toEqual({ ...empty, id: 0, name: 0, createdAt: 0, updatedAt: 0, people: 0 });
    for (const [field, id] of [["maps", M], ["recipes", W], ["tables", D]] as const) {
      const exporting = (item: string) => call("vic", "POST", "/api/projects/P/export", { [field]: [item] });
      expect(await exporting(id), field).toEqual(await exporting(randomUUID()));
    }
  });

  it("cannot name the dataset in SQL, as if there were none of that name", async () => {
    const query = async (name: string) => {
      const answer = await call("bob", "POST", "/api/query", { sql: `SELECT sentinel FROM ada.${name}` });
      return JSON.parse(JSON.stringify(answer).replaceAll(name, "<name>")) as Answer;
    };
    expect(await query("roads")).toMatchObject({ status: 200 });
    await takeOut("ada", "dataset");
    expect(await query("roads")).toEqual(await query("never"));
  });

  it("is told by the assistant what it tells of a thing that never existed", async () => {
    const bob = askingPerson("bob", origin, (provider) => { factory.provider = provider; });
    for (const kind of KINDS) await takeOut("ada", kind);
    for (const [name, key, id] of [["get_map", "id", M], ["get_recipe", "id", W], ["inspect_table", "name", D]] as const) {
      const never = randomUUID();
      const told = async (value: string) => {
        const { id: runId } = (await bob.call("/api/assistant/runs", {}).then((r) => r.json())) as { id: string };
        factory.provider = stubProvider([callsTools([name, { [key]: value }]), says("It is not there.")]);
        const stream = await (await bob.call("/api/assistant/messages", { runId, message: "Read it", history: [] })).text();
        const result = stream.trim().split("\n").map((line) => JSON.parse(line) as Record<string, unknown>).find((event) => event.type === "tool_result")!;
        return JSON.parse(JSON.stringify({ ok: result.ok, body: result.body }).replaceAll(value, "<id>")) as unknown;
      };
      const answer = await told(id);
      expect(answer, name).toMatchObject({ ok: false, body: { error: { code: "not_found" } } });
      expect(answer, name).toEqual(await told(never));
    }
  });
});

describe("what a removal leaves", () => {
  it("the dataset to somebody who has it through another project", async () => {
    const before = await call("cyd", "GET", `/api/tables/${D}`);
    expect(before).toMatchObject({ status: 200, body: { projectIds: ["P", "Q"] } });
    await takeOut("pat", "dataset");
    expect(await call("cyd", "GET", `/api/tables/${D}`)).toEqual({ ...before, body: { ...before.body as object, projectIds: ["Q"] } });
    expect(await call("cyd", "POST", "/api/query", { sql: "SELECT sentinel FROM ada.roads" })).toMatchObject({ status: 200, body: { preview: [{ sentinel: "ada roads" }] } });
  });

  it("the map and the workflow whole to their owner, whoever took them out", async () => {
    const own = async () => ({ map: (await call("ada", "GET", `/api/maps/${M}`)).body as Record<string, unknown>, flow: (await call("ada", "GET", `/api/recipes/${W}`)).body as { recipe: Record<string, unknown> },
      preview: (await call("ada", "GET", `/api/maps/${M}/preview`)).body });
    const before = await own();
    for (const kind of KINDS) await takeOut("pat", kind);
    const after = await own();
    // The mark a change of a document leaves, on it and on what is part of it.
    const unmarked = (value: unknown) => JSON.parse(JSON.stringify(value, (key, held) => (["editRevision", "lastChangedAt", "lastChangedBy"].includes(key) ? undefined : held)));
    expect(unmarked(after.map)).toEqual({ ...unmarked(before.map), projectId: null });
    expect(unmarked(after.flow)).toEqual({ ...unmarked(before.flow), recipe: { ...unmarked(before.flow).recipe, projectId: null } });
    expect(unmarked(after.preview)).toEqual(unmarked(before.preview));
    // The project's owner took them out and reaches them no more.
    for (const address of [`/api/maps/${M}`, `/api/recipes/${W}`, `/api/tables/${D}`]) expect((await call("pat", "GET", address)).status).toBe(404);
  });

  it("a published map open, with what its owner may still publish", async () => {
    const file = path.join(directory, "rails.csv");
    await writeFile(file, "sentinel,lon,lat\nbob rails,1,2\n");
    const rails = (await ingestFile(scopes.bob, file, "rails.csv")).id;
    fileDataset("P", rails);
    const revision = () => ({ expectedRevision: readDocumentRevision({ kind: "map", id: M })?.editRevision });
    const theirs = (await createLayer(scopes.ada, M, { name: "Rails", sql: "SELECT * FROM bob.rails" }, revision())).id;
    const { token } = publishMap(scopes.ada, M, {}, revision());
    const page = async () => (await call(null, "GET", `/api/published/${token}`)) as Answer & { body: { layers: { id: string; render: { ok: boolean } }[] } };
    const before = await page();
    expect(before.body.layers.map((layer) => [layer.id, layer.render.ok])).toEqual([[L, true], [theirs, true]]);
    // Her own map and dataset leave the project: readers see what they saw.
    await takeOut("pat", "map"); await takeOut("pat", "dataset");
    expect(await page()).toEqual(before);
    // Bob's dataset leaves it, which she drew by the project alone.
    unfileDataset("P", rails);
    const after = await page();
    expect(after.status).toBe(200);
    expect(after.body.layers.map((layer) => [layer.id, layer.render.ok])).toEqual([[L, true], [theirs, false]]);
    expect(JSON.stringify(after.body)).not.toContain("bob rails");
  });
});
