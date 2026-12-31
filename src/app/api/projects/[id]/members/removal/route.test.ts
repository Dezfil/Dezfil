import { mkdtemp, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ERROR_CATALOGUE } from "@/lib/api/error-catalogue";
import { createApiToken } from "@/lib/auth/credentials";
import { requireRequestAuth } from "@/lib/auth/http";
import { PERMISSION_REFUSAL } from "@/lib/auth/reach";
import type { AccountScope } from "@/lib/auth/scope";
import { resetQueryInstance } from "@/lib/duckdb";
import { ingestFile } from "@/lib/ingest/ingest";
import { createMap } from "@/lib/map-service";
import { closeMetadataDb, metadataDb } from "@/lib/metadata/db";
import { insertLayer } from "@/lib/metadata/maps";
import { addStep, createRecipe } from "@/lib/metadata/recipes";
import { normalizeStyle } from "@/lib/style/style";
import { testAccountRequest, testAccountScope } from "@/lib/test-support/accounts";
import { fileDataset, shareProject } from "@/lib/test-support/sharing";
import { GET } from "./route";

/**
 * What the question before a removal may say, to each person the whole
 * answer. Pat owns project P, where Ada is an editor and Vi a viewer; Ada
 * owns `roads`, which is in P and in her own Q. Out is in neither, Adm looks
 * after the instance. Everybody has a map or workflow of their own that uses
 * the dataset, and two are in P.
 *
 * Whole answers, never a search for one name: a number, a mark or an id would
 * tell as much of what a person may not see as its name does.
 */
const hold = vi.hoisted(() => ({ beforeAnalysis: undefined as undefined | (() => void), budgetMs: undefined as undefined | number, queries: [] as string[] }));
vi.mock("@/lib/query/references", async (original) => {
  const real = await original<typeof import("@/lib/query/references")>();
  return {
    ...real,
    serializeSql: (...[conn, sql]: Parameters<typeof real.serializeSql>) => { hold.queries.push(sql); return real.serializeSql(conn, sql); },
  };
});
vi.mock("@/lib/query/bounded", async (original) => {
  const real = await original<typeof import("@/lib/query/bounded")>();
  return {
    ...real,
    boundedEvaluation: (...[work, options]: Parameters<typeof real.boundedEvaluation>) => {
      hold.beforeAnalysis?.();
      return real.boundedEvaluation(work, hold.budgetMs === undefined ? options : { ...options, budgetMs: hold.budgetMs });
    },
  };
});

const initialDir = process.env.DEZFIL_DATA_DIR!;
let directory: string;
let scopes: Record<string, AccountScope>;
let roads: string;
let ids: Record<string, string>;
let ordinal = 0;

function map(owner: string, name: string, sql: string, project: string | null = null): string {
  const id = createMap(scopes[owner], name, project).id;
  insertLayer({ id: `${name}/layer`, mapId: id, name: `${name} layer`, sql, style: normalizeStyle({}), visible: true, tooltip: null, popup: null,
    publishedFields: null, inLegend: true, viz: { type: "points" }, filters: [], legendTitle: null, legendLabels: null, legendAttrs: null,
    ordinal: ordinal++, createdAt: "time", updatedAt: "time" });
  return ids[name] = id;
}
function workflow(owner: string, name: string, sql: string, project: string | null = null): string {
  const id = createRecipe(scopes[owner], name).id;
  addStep(id, { operation: "sql_step", parameters: { sql } });
  if (project) metadataDb().prepare("UPDATE recipes SET project_id = ? WHERE id = ?").run(project, id);
  return ids[name] = id;
}
const revision = (table: "maps" | "recipes", id: string) =>
  (metadataDb().prepare(`SELECT edit_revision AS revision FROM ${table} WHERE id = ?`).get(id) as { revision: string }).revision;

type Answer = { status: number; body: unknown };
async function ask(account: string, item: { kind?: string; id?: string } = { kind: "dataset", id: roads }, project = "P", bearer = false): Promise<Answer> {
  const query = new URLSearchParams({ ...(item.kind ? { kind: item.kind } : {}), ...(item.id ? { item: item.id } : {}) });
  const request = testAccountRequest(new Request(`http://instance.test/api/projects/${project}/members/removal?${query}`), metadataDb(), account);
  if (bearer) {
    const token = createApiToken(requireRequestAuth(request, metadataDb()), "Preview", metadataDb());
    request.headers.delete("cookie"); request.headers.set("authorization", `Bearer ${token.secret}`);
  }
  const response = await GET(request, { params: Promise.resolve({ id: project }) });
  return { status: response.status, body: await response.json() };
}
const FORBIDDEN = { status: 403, body: { error: { code: "forbidden", message: PERMISSION_REFUSAL } } };
const ABSENT = { status: 404, body: { error: { code: "not_found", message: ERROR_CATALOGUE.not_found } } };

const owner = (account: string) => ({ name: account, sqlName: account });
const ROADS = () => ({ kind: "dataset", id: roads, name: "roads", owner: owner("ada") });
const P = { id: "P", name: "Project P" };
const reads = (kind: "map" | "workflow", name: string, published = false) =>
  ({ kind, id: ids[name], name, ...(kind === "map" ? { published } : {}) });

beforeEach(async () => {
  directory = await mkdtemp(path.join(initialDir, "removal-preview-"));
  vi.stubEnv("DEZFIL_DATA_DIR", directory);
  closeMetadataDb(); resetQueryInstance();
  hold.beforeAnalysis = undefined; hold.budgetMs = undefined; hold.queries.length = 0; ids = {};
  scopes = Object.fromEntries(["pat", "ada", "vi", "out", "adm"].map((id) => [id, testAccountScope(undefined, id)]));
  metadataDb().prepare("UPDATE accounts SET is_admin = 1 WHERE id = 'adm'").run();
  await writeFile(path.join(directory, "roads.csv"), "id,lon,lat\n1,1,2\n2,3,4\n");
  await ingestFile(scopes.ada, path.join(directory, "roads.csv"), "roads.csv");
  roads = (metadataDb().prepare("SELECT id FROM data_tables WHERE name = 'roads'").get() as { id: string }).id;
  shareProject("pat", "P", [["ada", "editor"], ["vi", "viewer"]], [roads]);
  shareProject("ada", "Q", [], [roads]);
  map("ada", "Traffic", "SELECT * FROM roads", "P");
  metadataDb().prepare("UPDATE maps SET publish_token = 'public', published_at = 'time' WHERE id = ?").run(ids.Traffic);
  workflow("pat", "Clean up", "SELECT * FROM ada.roads", "P");
  map("ada", "Ada draft", "SELECT * FROM roads");
  map("pat", "Pat draft", "SELECT * FROM ada.roads");
  workflow("vi", "Vi secret", "SELECT * FROM ada.roads");
  map("out", "Out secret", "SELECT * FROM ada.roads");
  map("pat", "Pat other", "SELECT 1 AS roads");
});
afterEach(async () => { closeMetadataDb(); resetQueryInstance(); vi.unstubAllEnvs(); await rm(directory, { recursive: true, force: true }); });

describe("what taking a dataset out of a project would do", () => {
  it.each([false, true])("tells its owner and the project's owner what each can open, and nothing of the rest (token: %s)", async (bearer) => {
    expect(await ask("ada", undefined, "P", bearer)).toEqual({ status: 200, body: {
      item: ROADS(), project: P, complete: true, canPutBack: true,
      readers: [reads("map", "Ada draft"), reads("map", "Traffic", true), reads("workflow", "Clean up")],
    } });
    expect(await ask("pat", undefined, "P", bearer)).toEqual({ status: 200, body: {
      item: ROADS(), project: P, complete: true, canPutBack: false,
      readers: [reads("map", "Pat draft"), reads("map", "Traffic", true), reads("workflow", "Clean up")],
    } });
  });

  it("answers the same whether or not somebody else's private map uses it too", async () => {
    const before = { ada: await ask("ada"), pat: await ask("pat") };
    expect(before).toMatchObject({ ada: { status: 200 }, pat: { status: 200 } });
    map("out", "Another", "SELECT * FROM ada.roads");
    workflow("vi", "One more", "SELECT * FROM ada.roads");
    expect({ ada: await ask("ada"), pat: await ask("pat") }).toEqual(before);
    metadataDb().prepare("DELETE FROM maps WHERE owner_id = 'out'").run();
    metadataDb().prepare("DELETE FROM recipes WHERE owner_id = 'vi'").run();
    expect({ ada: await ask("ada"), pat: await ask("pat") }).toEqual(before);
  });

  it("refuses who may not take it out as taking it out does", async () => {
    expect(await ask("vi")).toEqual(FORBIDDEN);
    expect(await ask("out")).toEqual(ABSENT);
    expect(await ask("adm")).toEqual(ABSENT);
    // Not in this project, in a project of one's own, or not there at all.
    expect(await ask("ada", { kind: "dataset", id: "gone" })).toEqual(ABSENT);
    expect(await ask("ada", undefined, "gone")).toEqual(ABSENT);
    expect(await ask("pat", undefined, "Q")).toEqual(ABSENT);
    expect(await ask("ada", { kind: "map", id: ids["Ada draft"] })).toEqual(ABSENT);
    expect(await ask("ada", { kind: "map", id: roads })).toEqual(ABSENT);
  });

  it("does not name a project its owner is not in any more, nor what is only open through it", async () => {
    metadataDb().prepare("DELETE FROM project_people WHERE account_id = 'ada'").run();
    expect(await ask("ada")).toEqual({ status: 200, body: {
      item: ROADS(), project: { id: "P", name: null }, complete: true, canPutBack: false,
      readers: [reads("map", "Ada draft"), reads("map", "Traffic", true)],
    } });
  });

  it("offers no way back to an owner who may only look", async () => {
    metadataDb().prepare("UPDATE project_people SET role = 'viewer' WHERE account_id = 'ada'").run();
    expect(await ask("ada")).toMatchObject({ status: 200, body: { project: P, canPutBack: false } });
  });

  it("says the list may lack some where a query that the person can open could not be read, and nothing more", async () => {
    const before = { ada: await ask("ada"), pat: await ask("pat") };
    const unsure = (answer: Answer) => ({ ...answer, body: { ...answer.body as object, complete: false } });
    map("pat", "Half typed", "SELECT * FROM (");
    expect({ ada: await ask("ada"), pat: await ask("pat") }).toEqual({ ada: before.ada, pat: unsure(before.pat) });
    metadataDb().prepare("UPDATE maps SET project_id = 'P' WHERE id = ?").run(ids["Half typed"]);
    expect({ ada: await ask("ada"), pat: await ask("pat") }).toEqual({ ada: unsure(before.ada), pat: unsure(before.pat) });
  });

  it("answers the same whatever somebody else's private queries hold, and looks at none of them", async () => {
    const before = { ada: await ask("ada"), pat: await ask("pat") };
    hold.queries.length = 0;
    await ask("ada"); await ask("pat");
    const looked = [...hold.queries];
    expect(looked).toContain("SELECT * FROM ada.roads");
    map("out", "Half typed", "SELECT * FROM (");
    workflow("vi", "Half typed too", "SELECT 'nobody else reads this' FROM (");
    hold.queries.length = 0;
    expect({ ada: await ask("ada"), pat: await ask("pat") }).toEqual(before);
    expect(hold.queries).toEqual(looked);
  });

  it("answers for whoever's account is being deleted as if they and their work were gone", async () => {
    // Pat's own dataset, used by Ada's map in P and by Pat's draft.
    await writeFile(path.join(directory, "stops.csv"), "id,lon,lat\n1,1,2\n");
    await ingestFile(scopes.pat, path.join(directory, "stops.csv"), "stops.csv");
    const stops = (metadataDb().prepare("SELECT id FROM data_tables WHERE name = 'stops'").get() as { id: string }).id;
    fileDataset("P", stops);
    map("ada", "Ada stops", "SELECT * FROM pat.stops", "P");
    map("ada", "Ada half typed", "SELECT * FROM (", "P");
    map("pat", "Pat stops", "SELECT * FROM stops");
    const about = { kind: "dataset", id: stops };
    expect(await ask("pat", about)).toMatchObject({ status: 200, body: { complete: false, readers: [reads("map", "Ada stops"), reads("map", "Pat stops")] } });

    metadataDb().prepare("UPDATE accounts SET status = 'deleting' WHERE id = 'ada'").run();
    const leaving = await ask("pat", about);
    for (const account of ["pat", "vi", "out", "adm"]) {
      for (const item of [{ kind: "map", id: ids.Traffic }, { kind: "dataset", id: roads }]) expect(await ask(account, item), account).toEqual(ABSENT);
    }
    metadataDb().prepare("DELETE FROM maps WHERE owner_id = 'ada'").run();
    expect(await ask("pat", about)).toEqual(leaving);
    expect(leaving).toEqual({ status: 200, body: {
      item: { kind: "dataset", id: stops, name: "stops", owner: owner("pat") }, project: P, complete: true, canPutBack: true, readers: [reads("map", "Pat stops")],
    } });
  });

  it("holds to whose account is being deleted when the check ends", async () => {
    hold.beforeAnalysis = () => metadataDb().prepare("UPDATE accounts SET status = 'deleting' WHERE id = 'ada'").run();
    expect(await ask("pat")).toEqual(ABSENT);
  });

  it("forgets a query that could not be read once the person may not open it any more", async () => {
    map("ada", "Half typed", "SELECT * FROM (", "P");
    hold.beforeAnalysis = () => metadataDb().prepare("UPDATE maps SET project_id = NULL WHERE id = ?").run(ids["Half typed"]);
    expect(await ask("pat")).toMatchObject({ status: 200, body: { complete: true } });
  });

  it("answers without a list when the check ran out of time", async () => {
    hold.budgetMs = 0;
    expect(await ask("pat")).toEqual({ status: 200, body: { item: ROADS(), project: P, readers: [], complete: false, canPutBack: false } });
  });

  it("holds to what a person may see when the check ends", async () => {
    hold.beforeAnalysis = () => metadataDb().prepare("UPDATE maps SET project_id = NULL WHERE id = ?").run(ids.Traffic);
    expect(await ask("pat")).toEqual({ status: 200, body: {
      item: ROADS(), project: P, complete: true, canPutBack: false,
      readers: [reads("map", "Pat draft"), reads("workflow", "Clean up")],
    } });
    hold.beforeAnalysis = () => metadataDb().prepare("DELETE FROM project_datasets WHERE project_id = 'P'").run();
    expect(await ask("pat")).toEqual(ABSENT);
    fileDataset("P", roads);
    hold.beforeAnalysis = () => metadataDb().prepare("DELETE FROM projects WHERE id = 'P'").run();
    expect(await ask("pat")).toEqual(ABSENT);
  });

  it("stops looking when the person has gone", async () => {
    const leaving = new AbortController();
    hold.beforeAnalysis = () => leaving.abort();
    const request = testAccountRequest(new Request(`http://instance.test/api/projects/P/members/removal?kind=dataset&item=${roads}`, { signal: leaving.signal }), metadataDb(), "ada");
    const response = await GET(request, { params: Promise.resolve({ id: "P" }) });
    expect(response.status).toBe(499);
  });
});

describe("what taking a map or a workflow out of a project would do", () => {
  it("names it, whose it is and the revision to send, and lists nothing", async () => {
    const traffic = { kind: "map", id: ids.Traffic, name: "Traffic", owner: owner("ada"), editRevision: revision("maps", ids.Traffic), published: true };
    expect(await ask("ada", { kind: "map", id: ids.Traffic })).toEqual({ status: 200, body: { item: traffic, project: P, readers: [], complete: true, canPutBack: true } });
    expect(await ask("pat", { kind: "map", id: ids.Traffic })).toEqual({ status: 200, body: { item: traffic, project: P, readers: [], complete: true, canPutBack: false } });
    const flow = { kind: "workflow", id: ids["Clean up"], name: "Clean up", owner: owner("pat"), editRevision: revision("recipes", ids["Clean up"]) };
    expect(await ask("pat", { kind: "workflow", id: ids["Clean up"] })).toEqual({ status: 200, body: { item: flow, project: P, readers: [], complete: true, canPutBack: true } });
    // An editor may add, and take out only what is their own.
    expect(await ask("ada", { kind: "workflow", id: ids["Clean up"] })).toEqual(FORBIDDEN);
    expect(await ask("vi", { kind: "map", id: ids.Traffic })).toEqual(FORBIDDEN);
    expect(await ask("adm", { kind: "map", id: ids.Traffic })).toEqual(ABSENT);
  });
});

it("changes nothing", async () => {
  const everyRow = () => Object.fromEntries((metadataDb().prepare("SELECT name FROM sqlite_schema WHERE type = 'table' AND name NOT IN ('auth_sessions', 'auth_tokens')").all() as { name: string }[])
    .map(({ name }) => [name, metadataDb().prepare(`SELECT * FROM "${name}"`).all()]));
  const before = everyRow();
  await ask("ada"); await ask("pat"); await ask("ada", { kind: "map", id: ids.Traffic });
  expect(everyRow()).toEqual(before);
});

it.each([[{ id: "x" }, /"kind"/], [{ kind: "layer", id: "x" }, /"kind"/], [{ kind: "map" }, /"item"/]])("says which part of the address is missing: %j", async (item, message) => {
  expect(await ask("ada", item as { kind?: string; id?: string })).toEqual({ status: 400, body: { error: { code: "invalid_request", message: expect.stringMatching(message) } } });
});
