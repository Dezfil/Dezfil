import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resetQueryInstance } from "@/lib/duckdb";
import { ingestFile } from "@/lib/ingest/ingest";
import { isAdminRequest } from "@/lib/auth/request-policy";
import { createLayer } from "@/lib/layer-service";
import { createMap } from "@/lib/map-service";
import { closeMetadataDb, metadataDb } from "@/lib/metadata/db";
import { createProject } from "@/lib/metadata/projects";
import { insertConnection } from "@/lib/metadata/connections";
import { createCustomPalette } from "@/lib/metadata/palettes";
import { addStep, createRecipe } from "@/lib/metadata/recipes";
import { readDocumentRevision } from "@/lib/metadata/revisions";
import { shareProject } from "@/lib/test-support/sharing";
import { buildTools } from "@/lib/tools/tools";
import type { AssistantContext } from "./context";
import { pendingActions } from "./pending";
import type { ModelProvider } from "./provider";
import { stubProvider } from "./providers/stub";
import { assistantRuns } from "./runs";
import { requireSameNames } from "./subject-name";
import { askingPerson, callsTools, onMap, says } from "./testing/asking-person";
import { dispatchAssistantTestRoute } from "./testing/route-dispatch";

/**
 * A question names a map, a project, a workflow or a layer by its name alone,
 * and keeps the id beside it wherever the name could mean another one: where
 * somebody would otherwise agree to a change of the wrong thing.
 */

const factory = vi.hoisted(() => ({ provider: null as ModelProvider | null }));
vi.mock("@/lib/assistant/factory", () => ({ createProvider: () => factory.provider }));

const origin = "http://127.0.0.1:3218";
let dir: string;
/** Paths whose read fails, as the server refusing it would answer. */
let failing: string[];
beforeEach(async () => {
  await mkdir(path.join(process.cwd(), ".claude"), { recursive: true });
  dir = await mkdtemp(path.join(process.cwd(), ".tmp-confirmation-title-"));
  vi.stubEnv("DEZFIL_DATA_DIR", dir); vi.stubEnv("PORT", "3218"); vi.stubEnv("ANTHROPIC_API_KEY", "fixture-never-sent");
  closeMetadataDb(); resetQueryInstance(); assistantRuns.resetForTests(); pendingActions.resetForTests(); failing = [];
  vi.stubGlobal("fetch", (input: RequestInfo | URL, init?: RequestInit) => {
    const request = input instanceof Request ? input : new Request(String(input), init);
    if (request.method === "GET" && failing.includes(new URL(request.url).pathname)) return Promise.resolve(Response.json({ error: { code: "internal", message: "Out of order" } }, { status: 500 }));
    return dispatchAssistantTestRoute(request);
  });
});
afterEach(async () => { closeMetadataDb(); resetQueryInstance(); vi.unstubAllGlobals(); vi.unstubAllEnvs(); await rm(dir, { recursive: true, force: true }); });

const ada = () => askingPerson("ada", origin, (provider) => { factory.provider = provider; });
type Person = ReturnType<typeof ada>;
async function title(who: Person, tool: string, args: Record<string, unknown>, context?: AssistantContext) {
  const runId = await who.ask("Do it", [callsTools([tool, args]), says("As you wish.")], context);
  const waiting = (await who.waiting()).find((action) => action.runId === runId)!;
  // One question, wherever it is read.
  expect((await who.record(runId)).pending!.confirmation).toEqual(waiting.confirmation);
  expect(waiting.args).toEqual(args);
  await who.call(`/api/assistant/runs/${runId}`, undefined, "DELETE");
  return waiting.confirmation!.target;
}
async function layerOn(who: Person, mapId: string, name: string) {
  return createLayer(who.scope, mapId, { name, sql: "SELECT * FROM facts" }, { expectedRevision: readDocumentRevision({ kind: "map", id: mapId })?.editRevision });
}
async function facts(who: Person) {
  const csv = path.join(dir, "facts.csv"); await writeFile(csv, "city,lon,lat\nBerlin,13.4,52.5\n");
  await ingestFile(who.scope, csv, "facts.csv");
}

describe("a map", () => {
  it("is named alone in every question about it", async () => {
    const who = ada(), map = createMap(who.scope, "Collisions per 100k residents"); askingPerson("bea", origin, () => {});
    expect(await title(who, "publish_map", { id: map.id })).toBe("Publish Collisions per 100k residents?");
    expect(await title(who, "unpublish_map", { id: map.id })).toBe("Unpublish Collisions per 100k residents?");
    expect(await title(who, "delete_map", { id: map.id })).toBe("Delete Collisions per 100k residents?");
    expect(await title(who, "transfer_map", { id: map.id, to: "bea@example.test" })).toBe("Make someone else the owner of Collisions per 100k residents?");
    expect(await title(who, "update_map", { id: map.id, customBasemap: { url: "https://tiles.example.test/style.json" } })).toBe("Use the basemap style at https://tiles.example.test/style.json for the map Collisions per 100k residents?");
  });
  it.each(["Trams", " Trams  ", "Tr\u200bams"])("keeps its id while another one reads the same (%j)", async (other) => {
    const who = ada(), map = createMap(who.scope, "Trams"); createMap(who.scope, "x");
    metadataDb().prepare("UPDATE maps SET name = ? WHERE name = 'x'").run(other);
    expect(await title(who, "publish_map", { id: map.id })).toBe(`Publish Trams (${map.id})?`);
  });
  it.each(["\u200b", "\u3164\u2800", "\u034f \u0007"])("is asked about by its id when nobody can see its name (%j)", async (name) => {
    const who = ada(), map = createMap(who.scope, "x");
    metadataDb().prepare("UPDATE maps SET name = ? WHERE id = ?").run(name, map.id);
    expect(await title(who, "publish_map", { id: map.id })).toBe(`Publish ${map.id}?`);
  });
  it("gives its beginning and its id when the name is longer than anybody reads", async () => {
    const who = ada(), whole = createMap(who.scope, "x".repeat(200)), longer = createMap(who.scope, "y".repeat(201));
    expect(await title(who, "publish_map", { id: whole.id })).toBe(`Publish ${"x".repeat(200)}?`);
    expect(await title(who, "publish_map", { id: longer.id })).toBe(`Publish ${"y".repeat(200)}… (${longer.id})?`);
  });
  it("counts another person's map only when this person can open it", async () => {
    const who = ada(), bea = askingPerson("bea", origin, () => {}), map = createMap(who.scope, "Trams"), theirs = createMap(bea.scope, "Trams");
    expect(await title(who, "publish_map", { id: map.id })).toBe("Publish Trams?");
    shareProject("bea", "P", [["ada", "viewer"]]);
    metadataDb().prepare("UPDATE maps SET project_id = 'P' WHERE id = ?").run(theirs.id);
    expect(await title(who, "publish_map", { id: map.id })).toBe(`Publish Trams (${map.id})?`);
  });
  it("keeps its id when the others can't be read, and is asked about by id when it can't be read itself", async () => {
    const who = ada(), map = createMap(who.scope, "Trams");
    failing = ["/api/maps"];
    expect(await title(who, "publish_map", { id: map.id })).toBe(`Publish Trams (${map.id})?`);
    failing = [`/api/maps/${map.id}`];
    expect(await title(who, "publish_map", { id: map.id })).toBe(`Publish ${map.id}?`);
  });
});

it("a project is named alone, and with its id beside a second one of the name", async () => {
  const who = ada(), project = createProject(who.scope, { name: "Field work" });
  expect(await title(who, "delete_project", { id: project.id })).toBe("Delete Field work?");
  expect(await title(who, "transfer_project", { id: project.id, to: "bea@example.test" })).toBe("Make someone else the owner of Field work?");
  createProject(who.scope, { name: "Field work" });
  expect(await title(who, "delete_project", { id: project.id })).toBe(`Delete Field work (${project.id})?`);
});

it("a workflow is named alone, and with its id beside a second one of the name, and a node names its workflow", async () => {
  const who = ada(), workflow = createRecipe(who.scope, "Nightly");
  const step = addStep(workflow.id, { operation: "sql_step", parameters: { sql: "SELECT 1 AS v", name: "one" } });
  expect(await title(who, "delete_recipe", { id: workflow.id })).toBe("Delete Nightly?");
  const node = () => title(who, "remove_recipe_step", { id: workflow.id, stepId: step.id });
  expect(await node()).toBe("Remove one in Nightly?");
  createRecipe(who.scope, "Nightly");
  expect(await title(who, "delete_recipe", { id: workflow.id })).toBe(`Delete Nightly (${workflow.id})?`);
});

it("a connection is named alone: an account has no two of one name", async () => {
  const who = ada(), db = { name: "City data", host: "db.example.test", port: 5432, database: "gis", username: "reader", password: "fixture", ssl: true, sslVerify: true };
  const first = insertConnection(who.scope, { id: "c1", ...db });
  expect(await title(who, "delete_postgis_connection", { id: first.id })).toBe("Delete City data?");
});

describe("a table", () => {
  const CLEAR = { expectedRevision: "r1" };
  it("is asked about by every address its deletion takes, and named as it is called", async () => {
    const who = ada(); await facts(who);
    const { id } = metadataDb().prepare("SELECT id FROM data_tables WHERE name = 'facts'").get() as { id: string };
    const { sql_name: ada_ } = metadataDb().prepare("SELECT sql_name FROM accounts WHERE id = 'ada'").get() as { sql_name: string };
    for (const name of ["facts", "FACTS", `${ada_}.facts`, id]) {
      expect(await title(who, "delete_table", { name }), name).toBe("Delete facts?");
      expect(await title(who, "clear_table_geometry", { name, ...CLEAR }), name).toBe("Clear geometry from facts?");
    }
    // The address the call gives is the one that is deleted.
    await who.ask("Delete it", [callsTools(["delete_table", { name: "Facts" }]), says("Gone.")]);
    await who.answer((await who.waiting())[0].id, true);
    expect(metadataDb().prepare("SELECT 1 FROM data_tables WHERE id = ?").get(id)).toBeUndefined();
  });
  it("of another person is named with its owner where it can be opened, and is not there otherwise", async () => {
    const who = ada(), bea = askingPerson("bea", origin, () => {}); await facts(bea);
    const { id } = metadataDb().prepare("SELECT id FROM data_tables WHERE name = 'facts'").get() as { id: string };
    const { sql_name } = metadataDb().prepare("SELECT sql_name FROM accounts WHERE id = 'bea'").get() as { sql_name: string };
    for (const name of [`${sql_name}.facts`, id, "facts"]) {
      const runId = await who.ask("Delete it", [callsTools(["delete_table", { name }]), says("It is not there.")]);
      expect(await who.waiting(), name).toEqual([]);
      expect((await who.record(runId)).actions[0].status, name).toBe("refused");
    }
    shareProject("bea", "P", [["ada", "viewer"]], [id]);
    for (const name of [`${sql_name}.facts`, `${sql_name}.Facts`, id]) expect(await title(who, "delete_table", { name }), name).toBe(`Delete ${sql_name}.facts?`);
  });
  it("is asked about by the address the call gives when it can't be read", async () => {
    const who = ada(); await facts(who);
    failing = ["/api/tables/Facts"];
    expect(await title(who, "delete_table", { name: "Facts" })).toBe("Delete Facts?");
  });
});

describe("something that is not there", () => {
  const SAID = (noun: string) => `There is no such ${noun}, or you cannot open it. It may have been deleted already. Nothing was changed.`;
  const NOWHERE = "36394cb1-79ca-45c5-99cf-a5193d115778";
  /** The one action of the request, and what the model was told of it. */
  async function answered(who: Person, tool: string, args: Record<string, unknown>) {
    factory.provider = stubProvider([callsTools([tool, args]), says("It is gone already.")]);
    const { id: runId } = await (await who.call("/api/assistant/runs", {})).json() as { id: string };
    const stream = await (await who.call("/api/assistant/messages", { runId, message: "Do it", history: [] })).text();
    const events = stream.trim().split("\n").map((line) => JSON.parse(line) as { type: string; outcome?: string; label?: string; body?: { error?: { message: string } } });
    expect(events.map(({ type }) => type)).not.toContain("confirm_required");
    expect(await who.waiting()).toEqual([]);
    expect(await who.record(runId)).toMatchObject({ state: "completed", text: "It is gone already." });
    const { outcome, label, body } = events.find(({ type }) => type === "tool_result")!;
    return { outcome, label, said: body?.error?.message };
  }
  it.each([
    ["layer", "delete_layer", { id: NOWHERE }, "Delete the layer"], ["map", "delete_map", { id: NOWHERE }, "Delete the map"], ["map", "publish_map", { id: NOWHERE }, "Publish the map"],
    ["project", "delete_project", { id: NOWHERE }, "Delete the project"], ["workflow", "delete_recipe", { id: NOWHERE }, "Delete the workflow"], ["workflow", "run_recipe", { id: NOWHERE }, "Run the workflow"],
    ["connection", "delete_postgis_connection", { id: NOWHERE }, "Delete the connection"], ["table", "delete_table", { name: "nowhere" }, "Delete nowhere"],
  ])("is not asked about: a %s, by %s", async (noun, tool, args, line) => {
    const { outcome, label, said } = await answered(ada(), tool, args);
    expect([outcome, said]).toEqual(["refused", SAID(noun)]);
    // What was wanted, as its question would have said it: nothing was done.
    expect(label).toBe(line);
  });
  it("is told of a workflow or its node where a run was to begin at one", async () => {
    const who = ada(), workflow = createRecipe(who.scope, "Nightly");
    addStep(workflow.id, { operation: "sql_step", parameters: { sql: "SELECT 1 AS v", name: "one" } });
    expect((await answered(who, "run_recipe", { id: workflow.id, fromStepId: NOWHERE })).said).toBe(SAID("workflow or node"));
  });
  it("is not asked about when it was deleted a moment ago, and its name still stands in the record", async () => {
    const who = ada(); await facts(who);
    const here = createMap(who.scope, "Here"), roads = await layerOn(who, here.id, "Roads");
    const runId = await who.ask("Delete it", [callsTools(["delete_layer", { id: roads.id }]), callsTools(["delete_layer", { id: roads.id }]), says("Gone.")], onMap(here.id));
    await who.answer((await who.waiting())[0].id, true);
    const { actions } = await who.record(runId);
    expect(actions.slice(0, 2).map(({ label, status }) => [label, status])).toEqual([["Delete Roads", "succeeded"], ["Delete Roads", "refused"]]);
  }, 120_000); // Less than a second here, and up to half a minute on a hosted runner.
  it("is not asked about when it is a palette and there are others", async () => {
    const who = ada();
    const { label, name } = createCustomPalette({ label: "Reef", stops: [{ position: 0, color: "#003344" }, { position: 1, color: "#88ddcc" }] });
    expect(await answered(who, "delete_palette", { name: "custom-nowhere" })).toMatchObject({ outcome: "refused", said: SAID("palette") });
    expect(await title(who, "delete_palette", { name })).toContain(`Delete ${label}`);
  });
  it("is told in the same words to somebody it is hidden from", async () => {
    const who = ada(), theirs = createMap(askingPerson("bea", origin, () => {}).scope, "Payroll");
    expect((await answered(who, "delete_map", { id: theirs.id })).said).toBe(SAID("map"));
  });
});

describe("the record of what was read", () => {
  const line = async (who: Person, calls: Parameters<typeof callsTools>, context?: AssistantContext) =>
    (await who.record(await who.ask("Look", [callsTools(...calls), says("There.")], context))).actions.map(({ label }) => label);
  it("names a map that the page is about, or that an answer named before, and never by a made-up id", async () => {
    const who = ada(), map = createMap(who.scope, "Trams");
    expect(await line(who, [["list_layers", { id: map.id }]], onMap(map.id))).toEqual(["Listed the layers of the map Trams"]);
    expect(await line(who, [["get_map", { id: map.id }], ["list_layers", { id: map.id }]])).toEqual(["Read the map Trams", "Listed the layers of the map Trams"]);
    expect(await line(who, [["list_layers", { id: map.id }]])).toEqual(["Listed the layers of the map"]);
  });
});

describe("a layer", () => {
  it("of the map it was asked on is named alone, unless that map has two of the name", async () => {
    const who = ada(); await facts(who);
    const here = createMap(who.scope, "Here"), other = createMap(who.scope, "Other");
    const roads = await layerOn(who, here.id, "Roads"); await layerOn(who, other.id, "Roads");
    expect(await title(who, "delete_layer", { id: roads.id }, onMap(here.id))).toBe("Delete Roads?");
    await layerOn(who, here.id, "Roads");
    expect(await title(who, "delete_layer", { id: roads.id }, onMap(here.id))).toBe(`Delete Roads (${roads.id})?`);
  });
  it("of another map names that map too, and a copy of it doesn't matter", async () => {
    const who = ada(); await facts(who);
    const here = createMap(who.scope, "Here"), trams = createMap(who.scope, "Tram lines"), copy = createMap(who.scope, "Tram lines copy");
    const roads = await layerOn(who, trams.id, "Roads"); await layerOn(who, copy.id, "Roads"); await layerOn(who, here.id, "Roads");
    expect(await title(who, "delete_layer", { id: roads.id }, onMap(here.id))).toBe("Delete Roads in Tram lines?");
    // A request that named no map has none of its own to leave unsaid.
    expect(await title(who, "delete_layer", { id: roads.id })).toBe("Delete Roads in Tram lines?");
    // Two layers of the name on that map, then two maps of its name.
    await layerOn(who, trams.id, "Roads");
    expect(await title(who, "delete_layer", { id: roads.id }, onMap(here.id))).toBe(`Delete Roads (${roads.id}) in Tram lines?`);
    createMap(who.scope, "Tram lines");
    expect(await title(who, "delete_layer", { id: roads.id }, onMap(here.id))).toBe(`Delete Roads (${roads.id}) in Tram lines (${trams.id})?`);
  });
  it("never reads as another layer does: one on this map that is called like the two names together, or one of another split", async () => {
    const who = ada(); await facts(who);
    const here = createMap(who.scope, "Here"), trams = createMap(who.scope, "Tram lines");
    const roads = await layerOn(who, trams.id, "Roads"), there = () => title(who, "delete_layer", { id: roads.id }, onMap(here.id));
    expect(await there()).toBe("Delete Roads in Tram lines?");
    const local = await layerOn(who, here.id, "Roads  in Tram lines");
    expect(await there()).toBe(`Delete Roads (${roads.id}) in Tram lines?`);
    expect(await title(who, "delete_layer", { id: local.id }, onMap(here.id))).toBe(`Delete Roads  in Tram lines (${local.id})?`);
    // "A in B in C" is A on the map "B in C", and "A in B" on the map C.
    const north = createMap(who.scope, "North"), wide = createMap(who.scope, "Rails in North");
    const one = await layerOn(who, wide.id, "Old"), other = await layerOn(who, north.id, "Old in Rails");
    expect(await title(who, "delete_layer", { id: one.id }, onMap(here.id))).toBe(`Delete Old (${one.id}) in Rails in North?`);
    expect(await title(who, "delete_layer", { id: other.id }, onMap(here.id))).toBe(`Delete Old in Rails (${other.id}) in North?`);
  });
  it("may hold the word in its name where no map is called like the rest of it", async () => {
    const who = ada(); await facts(who);
    const here = createMap(who.scope, "Here"), stops = await layerOn(who, here.id, "Stops in Berlin");
    expect(await title(who, "delete_layer", { id: stops.id }, onMap(here.id))).toBe("Delete Stops in Berlin?");
    failing = ["/api/maps"];
    expect(await title(who, "delete_layer", { id: stops.id }, onMap(here.id))).toBe(`Delete Stops in Berlin (${stops.id})?`);
  });
  it("keeps every id it can't prove needless", async () => {
    const who = ada(); await facts(who);
    const here = createMap(who.scope, "Here"), trams = createMap(who.scope, "Tram lines"), roads = await layerOn(who, trams.id, "Roads");
    failing = ["/api/maps"];
    expect(await title(who, "delete_layer", { id: roads.id }, onMap(here.id))).toBe(`Delete Roads in Tram lines (${trams.id})?`);
    failing = [`/api/maps/${trams.id}`];
    expect(await title(who, "delete_layer", { id: roads.id }, onMap(here.id))).toBe(`Delete Roads (${roads.id})?`);
  });
});

it("a declined action's line reads as its question did", async () => {
  const who = ada(), map = createMap(who.scope, "Trams");
  const runId = await who.ask("Publish it", [callsTools(["publish_map", { id: map.id }]), says("Left as it is.")], onMap(map.id));
  const [{ id }] = await who.waiting();
  await who.answer(id, false);
  expect((await who.record(runId)).actions).toEqual([expect.objectContaining({ label: "Publish Trams", decision: "declined" })]);
});

describe("an approval of a question that named something without its id", () => {
  const names = (kind: "maps" | "layers" | "projects" | "recipes", id: string, name: string) => metadataDb().prepare(`UPDATE ${kind} SET name = ? WHERE id = ?`).run(name, id);
  async function approve(who: Person, tool: string, args: Record<string, unknown>, meanwhile: () => void, context?: AssistantContext) {
    const runId = await who.ask("Do it", [callsTools([tool, args]), says("Done.")], context);
    const [{ id }] = await who.waiting();
    meanwhile();
    await who.answer(id, true);
    return who.record(runId);
  }
  const renamed = (name: string) => ({ code: "assistant_target_renamed", message: `“${name}” was renamed after this was asked, so nothing ran. Send a new message.` });
  const published = (id: string) => (metadataDb().prepare("SELECT publish_token AS token FROM maps WHERE id = ?").get(id) as { token: string | null }).token !== null;

  it("runs nothing once that name is another's, and ends the request saying so", async () => {
    const who = ada(), roads = createMap(who.scope, "Roads");
    const record = await approve(who, "publish_map", { id: roads.id }, () => { names("maps", roads.id, "Payroll"); createMap(who.scope, "Roads"); });
    expect(record).toMatchObject({ state: "failed", error: renamed("Roads"), actions: [] });
    expect(published(roads.id)).toBe(false);
    expect(await who.waiting()).toEqual([]);
  });
  it("runs nothing either where the map a layer was said to be on has another name", async () => {
    const who = ada(); await facts(who);
    const here = createMap(who.scope, "Here"), trams = createMap(who.scope, "Tram lines"), roads = await layerOn(who, trams.id, "Roads");
    const ofMap = await approve(who, "delete_layer", { id: roads.id }, () => names("maps", trams.id, "Bus lines"), onMap(here.id));
    expect(ofMap.error).toEqual(renamed("Tram lines"));
    const ofLayer = await approve(who, "delete_layer", { id: roads.id }, () => names("layers", roads.id, "Paths"), onMap(here.id));
    expect(ofLayer.error).toEqual(renamed("Roads"));
    expect(metadataDb().prepare("SELECT id FROM layers WHERE id = ?").get(roads.id)).toBeDefined();
  });
  it("runs nothing on a renamed project or workflow", async () => {
    const who = ada(), project = createProject(who.scope, { name: "Field work" }), workflow = createRecipe(who.scope, "Nightly");
    expect((await approve(who, "delete_project", { id: project.id }, () => names("projects", project.id, "Archive"))).error).toEqual(renamed("Field work"));
    expect((await approve(who, "delete_recipe", { id: workflow.id }, () => names("recipes", workflow.id, "Hourly"))).error).toEqual(renamed("Nightly"));
    expect(metadataDb().prepare("SELECT id FROM recipes WHERE id = ?").get(workflow.id)).toBeDefined();
  });
  it("runs nothing when the name can't be read again", async () => {
    const who = ada(), roads = createMap(who.scope, "Roads");
    const record = await approve(who, "publish_map", { id: roads.id }, () => { failing = [`/api/maps/${roads.id}`]; });
    expect(record).toMatchObject({ state: "failed", error: { message: "What this question names could not be read, so nothing was started. Send a new message." }, actions: [] });
    expect(published(roads.id)).toBe(false);
  });
  it("is left to an action for admins where the list with the name is refused, and to no other", async () => {
    const forbidden = async () => Response.json({ error: { code: "forbidden", message: "An admin account is required." } }, { status: 403 });
    const bare = (path: string) => [{ name: "Ada", path, at: "name", entry: { collection: "", id: "a1" } }];
    await expect(requireSameNames(bare("/api/users"), forbidden)).resolves.toBeUndefined();
    await expect(requireSameNames(bare("/api/connections/postgis"), forbidden)).rejects.toMatchObject({ code: "internal" });
    // What such a list names is changed by an admin alone, too.
    const named = buildTools().filter(({ confirmation }) => confirmation?.subject.path && isAdminRequest(confirmation.subject.path));
    expect(named.map(({ name }) => name)).toContain("update_user_access");
    expect(named.filter(({ path }) => !isAdminRequest(path)).map(({ name }) => name)).toEqual([]);
  });
  it("runs as approved while the name stands, also beside a new one of the name", async () => {
    const who = ada(), roads = createMap(who.scope, "Roads");
    const record = await approve(who, "publish_map", { id: roads.id }, () => { createMap(who.scope, "Roads"); });
    expect(record.state).toBe("completed");
    expect(published(roads.id)).toBe(true);
  });
  it("needs no such check where the question gave the id, or once the thing is gone", async () => {
    const who = ada(), roads = createMap(who.scope, "Roads"); createMap(who.scope, "Roads");
    expect((await approve(who, "publish_map", { id: roads.id }, () => names("maps", roads.id, "Payroll"))).state).toBe("completed");
    expect(published(roads.id)).toBe(true);
    const parks = createMap(who.scope, "Parks");
    // The action itself finds that there is nothing to act on.
    const gone = await approve(who, "publish_map", { id: parks.id }, () => { metadataDb().prepare("DELETE FROM maps WHERE id = ?").run(parks.id); });
    expect(gone).toMatchObject({ state: "completed", actions: [expect.objectContaining({ status: "refused" })] });
  });
});

it("an approved action's line reads as its question did, while it runs, when it is done and when it was refused", async () => {
  const who = ada(), map = createMap(who.scope, "Trams");
  const runId = await who.ask("Publish it", [callsTools(["publish_map", { id: map.id }]), says("It is public.")], onMap(map.id));
  const [{ id }] = await who.waiting();
  const stream = await (await who.call("/api/assistant/messages", { resolution: { pending: id, approved: true } })).text();
  const labels = stream.trim().split("\n").map((line) => JSON.parse(line) as { type: string; label?: string }).filter((event) => event.type.startsWith("tool_")).map((event) => [event.type, event.label]);
  expect(labels).toEqual([["tool_call", "Publish Trams"], ["tool_result", "Publish Trams"]]);
  expect((await who.record(runId)).actions).toEqual([expect.objectContaining({ label: "Publish Trams", status: "succeeded", decision: "approved" })]);
  const gone = await who.ask("Delete it", [callsTools(["delete_map", { id: map.id }]), says("It was gone.")], onMap(map.id));
  const [action] = await who.waiting();
  metadataDb().prepare("DELETE FROM maps WHERE id = ?").run(map.id);
  await who.answer(action.id, true);
  expect((await who.record(gone)).actions).toEqual([expect.objectContaining({ label: "Delete Trams", status: "refused", decision: "approved" })]);
});
