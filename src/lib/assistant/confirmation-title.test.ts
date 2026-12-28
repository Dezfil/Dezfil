import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resetQueryInstance } from "@/lib/duckdb";
import { ingestFile } from "@/lib/ingest/ingest";
import { createLayer } from "@/lib/layer-service";
import { createMap } from "@/lib/map-service";
import { closeMetadataDb, metadataDb } from "@/lib/metadata/db";
import { createProject } from "@/lib/metadata/projects";
import { addStep, createRecipe } from "@/lib/metadata/recipes";
import { readDocumentRevision } from "@/lib/metadata/revisions";
import { shareProject } from "@/lib/test-support/sharing";
import type { AssistantContext } from "./context";
import { pendingActions } from "./pending";
import type { ModelProvider } from "./provider";
import { assistantRuns } from "./runs";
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

it("a workflow is named alone, and with its id beside a second one of the name; a node of it keeps its id", async () => {
  const who = ada(), workflow = createRecipe(who.scope, "Nightly");
  const step = addStep(workflow.id, { operation: "sql_step", parameters: { sql: "SELECT 1 AS v", name: "one" } });
  expect(await title(who, "delete_recipe", { id: workflow.id })).toBe("Delete Nightly?");
  expect(await title(who, "remove_recipe_step", { id: workflow.id, stepId: step.id })).toBe(`Remove one (${step.id})?`);
  createRecipe(who.scope, "Nightly");
  expect(await title(who, "delete_recipe", { id: workflow.id })).toBe(`Delete Nightly (${workflow.id})?`);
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
