import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resetQueryInstance } from "@/lib/duckdb";
import { ingestFile } from "@/lib/ingest/ingest";
import { createLayer } from "@/lib/layer-service";
import { createMap } from "@/lib/map-service";
import { closeMetadataDb } from "@/lib/metadata/db";
import { readDocumentRevision } from "@/lib/metadata/revisions";
import type { AssistantContext } from "./context";
import { pendingActions } from "./pending";
import type { ModelProvider } from "./provider";
import { assistantRuns } from "./runs";
import { askingPerson, callsTools, onMap, says } from "./testing/asking-person";
import { dispatchAssistantTestRoute } from "./testing/route-dispatch";

/**
 * The line of an action tells of a thing done, "Updated the layer Depots".
 * Where it was refused, or nobody knows what became of it, the line says what
 * was to be done, "Update the layer Depots": the past tense would tell of a
 * change that did not happen.
 */

const factory = vi.hoisted(() => ({ provider: null as ModelProvider | null }));
vi.mock("@/lib/assistant/factory", () => ({ createProvider: () => factory.provider }));

const origin = "http://127.0.0.1:3218";
let dir: string;
/** Writes to these paths end with the server's own failure. */
let failing: string[];
beforeEach(async () => {
  await mkdir(path.join(process.cwd(), ".claude"), { recursive: true });
  dir = await mkdtemp(path.join(process.cwd(), ".tmp-not-done-"));
  vi.stubEnv("DEZFIL_DATA_DIR", dir); vi.stubEnv("PORT", "3218"); vi.stubEnv("ANTHROPIC_API_KEY", "fixture-never-sent");
  closeMetadataDb(); resetQueryInstance(); assistantRuns.resetForTests(); pendingActions.resetForTests(); failing = [];
  vi.stubGlobal("fetch", (input: RequestInfo | URL, init?: RequestInit) => {
    const request = input instanceof Request ? input : new Request(String(input), init);
    if (request.method !== "GET" && failing.includes(new URL(request.url).pathname)) return Promise.resolve(Response.json({ error: { code: "internal", message: "Out of order" } }, { status: 500 }));
    return dispatchAssistantTestRoute(request);
  });
});
afterEach(async () => { closeMetadataDb(); resetQueryInstance(); vi.unstubAllGlobals(); vi.unstubAllEnvs(); await rm(dir, { recursive: true, force: true }); });

const ada = () => askingPerson("ada", origin, (provider) => { factory.provider = provider; });
type Person = ReturnType<typeof ada>;
async function depots(who: Person) {
  const csv = path.join(dir, "facts.csv"); await writeFile(csv, "city,lon,lat\nBerlin,13.4,52.5\n");
  await ingestFile(who.scope, csv, "facts.csv");
  const map = createMap(who.scope, "Yard");
  const layer = await createLayer(who.scope, map.id, { name: "Depots", sql: "SELECT * FROM facts" }, { expectedRevision: readDocumentRevision({ kind: "map", id: map.id })?.editRevision });
  return { map, layer };
}
/** The lines a turn left behind, each with how its action ended. */
async function lines(who: Person, calls: [string, Record<string, unknown>][], context?: AssistantContext) {
  const runId = await who.ask("Do it", [callsTools(...calls), says("As you wish.")], context);
  return (await who.record(runId)).actions.map(({ label, status }) => [status, label]);
}

describe("the line of an action", () => {
  it("tells of what was done, and of what was to be done where it was refused", async () => {
    const who = ada(), { map, layer } = await depots(who);
    expect(await lines(who, [
      ["get_layer", { id: layer.id }],
      ["update_layer", { id: layer.id, name: "Depots", sql: "SELECT nowhere FROM facts" }],
      ["run_sql", { sql: "SELECT nowhere FROM facts" }],
      ["update_layer", { id: layer.id, name: "Yards" }],
    ], onMap(map.id))).toEqual([
      ["succeeded", "Read the layer Depots"],
      ["refused", "Update the layer Depots"],
      ["refused", "Run a query"],
      ["succeeded", "Updated the layer Yards"],
      // The look at the map after a change, which has no browser to draw it here.
      ["refused", "Check the map"],
    ]);
  });

  it("says it so too where the page does not let the assistant act, and where the outcome is not known", async () => {
    const who = ada(), { map, layer } = await depots(who);
    expect(await lines(who, [["update_layer", { id: layer.id, name: "Yards" }]], { page: "sql", draft: "", selection: null, lastExecution: null } as AssistantContext))
      .toEqual([["refused", expect.stringMatching(/^Update the layer/)]]);
    failing = [`/api/layers/${layer.id}`];
    expect(await lines(who, [["get_layer", { id: layer.id }], ["update_layer", { id: layer.id, name: "Yards" }]], onMap(map.id)))
      .toEqual([["succeeded", "Read the layer Depots"], ["uncertain", "Update the layer Yards"]]);
  });

  it("stays the question's words where one was asked, whatever was answered", async () => {
    const who = ada(), { map } = await depots(who);
    for (const [approved, status] of [[false, "refused"], [true, "succeeded"]] as const) {
      const runId = await who.ask("Publish it", [callsTools(["publish_map", { id: map.id }]), says("As you wish.")], onMap(map.id));
      const waiting = (await who.waiting()).find((action) => action.runId === runId)!;
      await who.answer(waiting.id, approved);
      expect((await who.record(runId)).actions.map(({ label, status: ended }) => [ended, label])).toEqual([[status, "Publish Yard"]]);
    }
  });
});
