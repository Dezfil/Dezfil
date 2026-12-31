import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PERMISSION_REFUSAL } from "@/lib/auth/reach";
import { resetQueryInstance } from "@/lib/duckdb";
import { ingestFile } from "@/lib/ingest/ingest";
import { createMap } from "@/lib/map-service";
import { closeMetadataDb, metadataDb } from "@/lib/metadata/db";
import { insertLayer } from "@/lib/metadata/maps";
import { addStep, createRecipe } from "@/lib/metadata/recipes";
import { defaultStyle } from "@/lib/style/defaults";
import { fileDataset, shareProject } from "@/lib/test-support/sharing";
import { pendingActions } from "./pending";
import type { ModelProvider } from "./provider";
import { assistantRuns } from "./runs";
import { askingPerson, callsTools, says } from "./testing/asking-person";
import { dispatchAssistantTestRoute } from "./testing/route-dispatch";

/**
 * Taking something out of a project ends other people's access, so the
 * assistant asks first, as the page does, and says what the page says: which
 * thing leaves which project, and what uses it as far as the person can open
 * it. A map or workflow is in one project at most, so adding it to another
 * one takes it out too. Adding what was in none only shares, and an Undo puts
 * back what the person had there: neither asks.
 */
const factory = vi.hoisted(() => ({ provider: null as ModelProvider | null }));
vi.mock("@/lib/assistant/factory", () => ({ createProvider: () => factory.provider }));

const origin = "http://127.0.0.1:3218";
let dir: string;
beforeEach(async () => {
  await mkdir(path.join(process.cwd(), ".claude"), { recursive: true });
  dir = await mkdtemp(path.join(process.env.DEZFIL_DATA_DIR ?? process.cwd(), "removal-confirmation-"));
  vi.stubEnv("DEZFIL_DATA_DIR", dir); vi.stubEnv("PORT", "3218"); vi.stubEnv("ANTHROPIC_API_KEY", "fixture-never-sent");
  closeMetadataDb(); resetQueryInstance(); assistantRuns.resetForTests(); pendingActions.resetForTests();
  vi.stubGlobal("fetch", (input: RequestInfo | URL, init?: RequestInit) =>
    dispatchAssistantTestRoute(input instanceof Request ? input : new Request(String(input), init)));
});
afterEach(async () => { closeMetadataDb(); resetQueryInstance(); vi.unstubAllGlobals(); vi.unstubAllEnvs(); await rm(dir, { recursive: true, force: true }); });

const person = (id: string) => askingPerson(id, origin, (provider) => { factory.provider = provider; });
const projectOf = (id: string) => (metadataDb().prepare("SELECT project_id AS project FROM maps WHERE id = ?").get(id) as { project: string | null }).project;

/** Bo's project "Survey", with Ada as an editor and her map in it. */
function shared() {
  const ada = person("ada"), bo = person("bo");
  shareProject("bo", "P", [["ada", "editor"]]);
  metadataDb().prepare("UPDATE projects SET name = 'Survey' WHERE id = 'P'").run();
  const map = createMap(ada.scope, "Trams", "P");
  return { ada, bo, map };
}

it("asks before it takes something out, and takes it out on the word alone", async () => {
  const { ada, map } = shared();
  for (const approved of [false, true]) {
    await ada.ask("Take Trams out of Survey", [callsTools(["update_project_members", { id: "P", removeMaps: [map.id] }]), says("As you wish.")]);
    const [asked] = await ada.waiting();
    expect(asked.confirmation).toEqual({
      target: "Take Trams out of Survey?",
      button: "Take out",
      consequence: "People who rely on this project may no longer be able to open it. Nothing is deleted.",
    });
    expect(projectOf(map.id)).toBe("P");
    await ada.answer(asked.id, approved);
    expect(projectOf(map.id)).toBe(approved ? null : "P");
  }
});

it("asks nothing for an addition, nor for an Undo", async () => {
  const { ada } = shared();
  const other = createMap(ada.scope, "Buses");
  await ada.ask("Add Buses", [callsTools(["list_maps", {}]), callsTools(["update_project_members", { id: "P", addMaps: [other.id], removeMaps: [] }]), says("Done.")]);
  expect(await ada.waiting()).toEqual([]);
  expect(projectOf(other.id)).toBe("P");

  const taken = await ada.call(`/api/projects/P/members`, { removeMaps: [other.id],
    expectedRevisions: { [`map:${other.id}`]: (metadataDb().prepare("SELECT edit_revision AS revision FROM maps WHERE id = ?").get(other.id) as { revision: string }).revision } }, "PATCH");
  const { undo: [{ receipt }] } = await taken.json() as { undo: { receipt: string }[] };
  expect(projectOf(other.id)).toBeNull();
  await ada.ask("Put it back", [callsTools(["undo_project_removal", { id: "P", receipt }]), says("Done.")]);
  expect(await ada.waiting()).toEqual([]);
  expect(projectOf(other.id)).toBe("P");
});

describe("an addition that takes a map or workflow out of the project it is in", () => {
  it.each(["map", "workflow"] as const)("asks before it moves a %s, naming both projects, and moves it on the word alone", async (kind) => {
    const { ada, map } = shared();
    const flow = createRecipe(ada.scope, "Cleaning").id;
    metadataDb().prepare("UPDATE recipes SET project_id = 'P' WHERE id = ?").run(flow);
    shareProject("ada", "Q", []);
    metadataDb().prepare("UPDATE projects SET name = 'Rides' WHERE id = 'Q'").run();
    const place = () => (kind === "map" ? projectOf(map.id) : (metadataDb().prepare("SELECT project_id AS project FROM recipes WHERE id = ?").get(flow) as { project: string | null }).project);
    const change = kind === "map" ? { addMaps: [map.id] } : { addRecipes: [flow] }, name = kind === "map" ? "Trams" : "Cleaning";
    for (const approved of [false, true]) {
      await ada.ask("Add it to Rides", [callsTools(["update_project_members", { id: "Q", ...change }]), says("As you wish.")]);
      const [asked] = await ada.waiting();
      expect(asked.confirmation).toEqual({
        target: `Take ${name} out of Survey?`, button: "Take out",
        consequence: "It moves to Rides. People who rely on Survey may no longer be able to open it. Nothing is deleted.",
      });
      expect(place()).toBe("P");
      await ada.answer(asked.id, approved);
      expect(place()).toBe(approved ? "Q" : "P");
    }
    // There already: nothing leaves anything.
    await ada.ask("Add it to Rides", [callsTools(["update_project_members", { id: "Q", ...change }]), says("Done.")]);
    expect(await ada.waiting()).toEqual([]);
  });

  it("says which of two projects of one name it goes to, and which it leaves, by the identifier", async () => {
    const { ada, map } = shared();
    shareProject("ada", "Q", []); shareProject("ada", "R", []);
    metadataDb().prepare("UPDATE projects SET name = 'Rides' WHERE id IN ('Q', 'R')").run();
    const question = async (id: string) => {
      await ada.ask("Add it to Rides", [callsTools(["update_project_members", { id, addMaps: [map.id] }]), says("As you wish.")]);
      const asked = (await ada.waiting()).at(-1)!;
      await ada.answer(asked.id, true);
      return asked.confirmation;
    };
    expect(await question("Q")).toMatchObject({ target: "Take Trams out of Survey?",
      consequence: "It moves to Rides (Q). People who rely on Survey may no longer be able to open it. Nothing is deleted." });
    expect(await question("R")).toMatchObject({ target: "Take Trams out of Rides (Q)?",
      consequence: "It moves to Rides (R). People who rely on Rides (Q) may no longer be able to open it. Nothing is deleted." });
    expect(projectOf(map.id)).toBe("R");
  });

  it("runs nothing when the project it goes to was given another name while the question waited", async () => {
    const { ada, map } = shared();
    shareProject("ada", "Q", []);
    await ada.ask("Add it", [callsTools(["update_project_members", { id: "Q", addMaps: [map.id] }]), says("Done.")]);
    const [asked] = await ada.waiting();
    metadataDb().prepare("UPDATE projects SET name = 'Other' WHERE id = 'Q'").run();
    const resumed = await (await ada.call("/api/assistant/messages", { resolution: { pending: asked.id, approved: true } })).text();
    expect(resumed).toContain("“Project Q” was renamed after this was asked, so nothing ran.");
    expect(projectOf(map.id)).toBe("P");
  });

  it("asks for a new project made of it, and for none made of what was in no project", async () => {
    const { ada, map } = shared();
    const other = createMap(ada.scope, "Buses");
    await ada.ask("Make Rides of Buses", [callsTools(["list_maps", {}]), callsTools(["create_project", { name: "Rides", members: { addMaps: [other.id] } }]), says("Done.")]);
    expect(await ada.waiting()).toEqual([]);
    expect(projectOf(other.id)).not.toBeNull();
    await ada.ask("Make Lines of Trams", [callsTools(["create_project", { name: "Lines", members: { addMaps: [map.id] } }]), says("Done.")]);
    const [asked] = await ada.waiting();
    expect(asked.confirmation).toEqual({
      target: "Create Lines and take Trams out of Survey?", button: "Create project",
      consequence: "People who rely on Survey may no longer be able to open it. Nothing is deleted.",
    });
    expect(metadataDb().prepare("SELECT 1 FROM projects WHERE name = 'Lines'").get()).toBeUndefined();
    await ada.answer(asked.id, true);
    expect(projectOf(map.id)).toBe((metadataDb().prepare("SELECT id FROM projects WHERE name = 'Lines'").get() as { id: string }).id);
  });

  it("does not name a project the person has left", async () => {
    const { ada, map } = shared();
    shareProject("ada", "Q", []);
    metadataDb().prepare("DELETE FROM project_people WHERE account_id = 'ada'").run();
    await ada.ask("Add it to my project", [callsTools(["update_project_members", { id: "Q", addMaps: [map.id] }]), says("As you wish.")]);
    const [asked] = await ada.waiting();
    expect(asked.confirmation!.target).toBe("Take Trams out of a project you’re not in?");
    expect(JSON.stringify(asked)).not.toContain("Survey");
  });
});

describe("the question before a dataset leaves", () => {
  async function dataset() {
    const people = shared();
    await writeFile(path.join(dir, "roads.csv"), "id,lon,lat\n1,1,2\n");
    const { id } = await ingestFile(people.ada.scope, path.join(dir, "roads.csv"), "roads.csv");
    fileDataset("P", id);
    const drawing = (map: string, layer: string, sql: string) => insertLayer({ id: layer, mapId: map, name: layer, sql, style: defaultStyle(null), visible: true, tooltip: null, popup: null,
      publishedFields: null, inLegend: true, viz: { type: "points" }, filters: [], legendTitle: null, legendLabels: null, legendAttrs: null, ordinal: 0, createdAt: "time", updatedAt: "time" });
    drawing(people.map.id, "trams", "SELECT * FROM roads");
    const flow = createRecipe(people.ada.scope, "Cleaning").id;
    addStep(flow, { operation: "sql_step", parameters: { sql: "SELECT * FROM roads" } });
    // Bo's own, which Ada cannot open.
    drawing(createMap(people.bo.scope, "Bo's secret").id, "secret", "SELECT * FROM ada.roads");
    return { ...people, id, drawing };
  }
  const question = async (ada: ReturnType<typeof person>, args: Record<string, unknown>) => {
    await ada.ask("Take it out", [callsTools(["update_project_members", { id: "P", ...args }]), says("As you wish.")]);
    return (await ada.waiting()).at(-1)!.confirmation;
  };

  it("names what uses it, as far as the person can open that, and no more", async () => {
    const { ada, id, map } = await dataset();
    const ends = "People who rely on this project may no longer be able to open it. Nothing is deleted.";
    expect(await question(ada, { removeTables: [id] })).toEqual({ target: "Take roads out of Survey?", button: "Take out",
      consequence: `${ends} Maps and workflows you can open that use it: Trams and Cleaning.` });
    // With others, each is named, and each dataset with what uses it.
    expect(await question(ada, { removeTables: [id], removeMaps: [map.id] })).toEqual({ target: "Take 2 items out of Survey?", button: "Take out",
      consequence: "They are Trams and roads. People who rely on this project may no longer be able to open them. Nothing is deleted. Maps and workflows you can open that use roads: Trams and Cleaning." });
  });

  it("says that the list may lack some where a query could not be read", async () => {
    const { ada, id, drawing } = await dataset();
    drawing(createMap(ada.scope, "Half typed").id, "half", "SELECT * FROM (");
    expect((await question(ada, { removeTables: [id] }))!.consequence).toMatch(/use it: Trams and Cleaning\. This list may be incomplete\.$/);
  });

  it("asks without a name where the thing cannot be looked at", async () => {
    const { ada } = await dataset();
    expect((await question(ada, { removeTables: ["not-there"] }))!.target).toBe("Take not-there out of Survey?");
  });
});

it("runs nothing when the thing was moved while the question waited", async () => {
  const { ada, map } = shared();
  shareProject("ada", "Q", []); shareProject("ada", "R", []);
  await ada.ask("Add it to Q", [callsTools(["update_project_members", { id: "Q", addMaps: [map.id] }]), says("Done.")]);
  const [asked] = await ada.waiting();
  metadataDb().prepare("UPDATE maps SET project_id = 'R', edit_revision = 'ffffffffffffffffffffffffffffffff' WHERE id = ?").run(map.id);
  const resumed = await (await ada.call("/api/assistant/messages", { resolution: { pending: asked.id, approved: true } })).text();
  expect(resumed.trim().split("\n").map((line) => JSON.parse(line))).toContainEqual(expect.objectContaining({ type: "error", code: "assistant_target_renamed",
    message: "Trams was moved after this was asked, so nothing ran. Send a new message." }));
  expect(projectOf(map.id)).toBe("R");
});

it("takes nothing out for somebody who may not, whatever they agree to", async () => {
  const { bo, map: hers } = shared();
  const his = createMap(bo.scope, "Bo's trams", "P");
  const ada = person("ada");
  await ada.ask("Take it out", [callsTools(["update_project_members", { id: "P", removeMaps: [his.id] }]), says("It was refused.")]);
  const [asked] = await ada.waiting();
  const resumed = await (await ada.call("/api/assistant/messages", { resolution: { pending: asked.id, approved: true } })).text();
  expect(resumed.trim().split("\n").map((line) => JSON.parse(line))).toContainEqual(expect.objectContaining({ type: "tool_result", tool: "update_project_members", ok: false,
    body: { error: expect.objectContaining({ code: "forbidden", message: PERMISSION_REFUSAL }) } }));
  expect([projectOf(his.id), projectOf(hers.id)]).toEqual(["P", "P"]);
});
