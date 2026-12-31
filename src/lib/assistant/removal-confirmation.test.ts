import { mkdir, mkdtemp, rm } from "node:fs/promises";
import path from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { PERMISSION_REFUSAL } from "@/lib/auth/reach";
import { resetQueryInstance } from "@/lib/duckdb";
import { createMap } from "@/lib/map-service";
import { closeMetadataDb, metadataDb } from "@/lib/metadata/db";
import { shareProject } from "@/lib/test-support/sharing";
import { pendingActions } from "./pending";
import type { ModelProvider } from "./provider";
import { assistantRuns } from "./runs";
import { askingPerson, callsTools, says } from "./testing/asking-person";
import { dispatchAssistantTestRoute } from "./testing/route-dispatch";

/**
 * Taking something out of a project ends other people's access, so the
 * assistant asks first, as the page does. Adding only shares, and an Undo
 * puts back what the person had there: neither asks.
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
      target: "Take items out of Survey?",
      button: "Take out",
      consequence: "People who rely on this project may no longer be able to open them. Nothing is deleted.",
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
