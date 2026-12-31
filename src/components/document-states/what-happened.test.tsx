import { mkdtemp, rm } from "node:fs/promises";
import path from "node:path";
import { act, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { dispatchAssistantTestRoute } from "@/lib/assistant/testing/route-dispatch";
import { resetQueryInstance } from "@/lib/duckdb";
import { createLayer } from "@/lib/layer-service";
import { createMap } from "@/lib/map-service";
import { getAccount } from "@/lib/metadata/accounts";
import { closeMetadataDb, metadataDb } from "@/lib/metadata/db";
import type { MapWithLayers } from "@/lib/metadata/maps";
import { fileRecipe } from "@/lib/metadata/projects";
import { addStep, createRecipe } from "@/lib/metadata/recipes";
import { readDocumentRevision } from "@/lib/metadata/revisions";
import { testAccountRequest, testAccountScope } from "@/lib/test-support/accounts";
import { shareProject } from "@/lib/test-support/sharing";
import { resetTileBuilds, tileBuildsSettled } from "@/lib/tiles/build";
import { MapStateCards } from "../builder/unsaved/MapStateCards";
import { useMapStates } from "../builder/unsaved/use-map-states";
import { useBuilderMutations } from "../builder/use-builder-mutations";
import { SignedIn } from "../sharing/signed-in";
import { installDomHost, type HostElement } from "../testing/dom-host";
import { StaleCard } from "../workflow-canvas/StaleCard";
import { useLaterWorkflow } from "../workflow-canvas/use-later-workflow";
import { WorkflowDocument } from "../workflow-canvas/workflow-document";
import { WorkflowFactsProvider } from "../workflow-canvas/workflow-facts";
import { CanvasRecoveryContext } from "../workflow-canvas/WorkflowRecovery";
import type { WorkflowListing } from "../workflow-model";

/**
 * Two people at one map and one workflow, through the routes: Mara has it
 * open, somebody else does something to it, and Mara's next change is
 * refused. The card says what happened: it was changed, a part of it was
 * removed, or it is no longer available, and offers the way on that helps.
 *
 * Ada owns both, in Pat's project; Mara, Jonas and Ilse are Editors there.
 */

vi.mock("../use-unsaved-navigation", () => ({ useUnsavedNavigation: () => {} }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push() {}, refresh() {} }), usePathname: () => "/" }));

const initialDir = process.env.DEZFIL_DATA_DIR!, origin = "http://127.0.0.1:3218";
const PEOPLE = { pat: "Pat Olsen", ada: "Ada Brink", mara: "Mara Vogel", jonas: "Jonas Weber", ilse: "Ilse Brandt" };
type Person = keyof typeof PEOPLE;
let directory: string, M: string, L: string, W: string, S: string;
let host: ReturnType<typeof installDomHost>, page: HostElement, root: ReturnType<typeof createRoot>;
const reload = vi.fn(), assign = vi.fn();

/** Who has the page open. */
let me: Person = "mara";
const send = (person: Person, address: string, init?: RequestInit) =>
  dispatchAssistantTestRoute(testAccountRequest(new Request(origin + address, init), undefined, person));
/** What somebody else does, on the version they have before them. */
async function does(person: Person, method: string, address: string, body?: unknown, on?: { kind: "map" | "workflow"; id: string }) {
  const headers = new Headers(body === undefined ? {} : { "content-type": "application/json" });
  if (on) headers.set("X-Edit-Revision", readDocumentRevision(on)!.editRevision!);
  const response = await send(person, address, { method, headers, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  expect(response.ok, `${method} ${address}: ${response.status} ${await response.clone().text()}`).toBe(true);
}

beforeEach(async () => {
  directory = await mkdtemp(path.join(initialDir, "what-happened-"));
  vi.stubEnv("DEZFIL_DATA_DIR", directory); vi.stubEnv("PORT", "3218");
  closeMetadataDb(); resetQueryInstance(); resetTileBuilds();
  for (const [id, name] of Object.entries(PEOPLE)) {
    testAccountScope(undefined, id);
    metadataDb().prepare("UPDATE accounts SET name = ? WHERE id = ?").run(name, id);
  }
  const ada = testAccountScope(undefined, "ada");
  shareProject("pat", "P", [["ada", "editor"], ["mara", "editor"], ["jonas", "editor"], ["ilse", "editor"]]);
  M = createMap(ada, "Survey", "P").id;
  const layer = (name: string) => createLayer(ada, M, { name, sql: "SELECT 1 AS n, ST_Point(1, 2) AS geom" }, { expectedRevision: readDocumentRevision({ kind: "map", id: M })?.editRevision });
  L = (await layer("Hotspots")).id;
  await layer("Roads");
  W = createRecipe(ada, "Cleaning").id;
  fileRecipe(W, "P");
  S = addStep(W, { operation: "sql_step", parameters: { sql: "SELECT 1 AS n", name: "cleaned" } }).id;
  addStep(W, { operation: "sql_step", parameters: { sql: "SELECT 2 AS n", name: "kept" } });

  me = "mara";
  reload.mockClear(); assign.mockClear();
  host = installDomHost();
  const location = { href: `${origin}/`, reload, assign };
  Object.assign(host.window, { location });
  vi.stubGlobal("location", location);
  vi.stubGlobal("fetch", (input: RequestInfo | URL, init?: RequestInit) => send(me, String(input), init));
  page = host.document.createElement("div");
  host.document.body.appendChild(page);
  root = createRoot(page as unknown as Element);
});
afterEach(async () => {
  act(() => root.unmount()); host.uninstall();
  await tileBuildsSettled();
  vi.unstubAllGlobals(); vi.unstubAllEnvs();
  closeMetadataDb(); resetQueryInstance(); resetTileBuilds();
  await rm(directory, { recursive: true, force: true });
});

const signedIn = () => ({ name: PEOPLE[me], sqlName: getAccount(me)!.sqlName });
const settle = () => act(async () => { for (let i = 0; i < 20; i++) await new Promise((done) => setTimeout(done, 5)); });
const show = async (node: ReactNode) => { await act(async () => root.render(<SignedIn account={signedIn()}>{node}</SignedIn>)); await settle(); };

/** Each opens the thing as that person does, and makes a change to one part of it. */
const OPEN = {
  map: async () => {
    const opened = await (await send(me, `/api/maps/${M}`)).json() as MapWithLayers;
    let editor!: ReturnType<typeof useBuilderMutations>;
    function Builder() {
      const [map, setMap] = useState<MapWithLayers | null>(opened);
      const rendersRef = useRef({});
      const mutations = useBuilderMutations({ mapId: M, map, setMap, rendersRef, replaceRenders: async () => null, setSelectedId() {}, refreshLayer: async () => {} });
      const { sequence, serverMapRef } = mutations;
      useEffect(() => { editor = mutations; });
      useEffect(() => { sequence.accept(opened); serverMapRef.current = opened; }, [sequence, serverMapRef]);
      const states = useMapStates(M, mutations, map);
      return <MapStateCards mapId={M} mutations={mutations} states={states} />;
    }
    await show(<Builder />);
    return async () => {
      await act(async () => { await editor.request(`/api/layers/${L}`, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ visible: false }) }); });
      await settle();
    };
  },
  workflow: async () => {
    const opened = (await (await send(me, `/api/recipes/${W}`)).json() as { recipe: WorkflowListing }).recipe;
    const { operations } = await (await send(me, "/api/operations")).json();
    const document = new WorkflowDocument(W);
    document.recipe = opened; document.accept(opened);
    const reader = signedIn().sqlName;
    function Canvas() {
      const stale = useSyncExternalStore(document.subscribe, document.snapshot, document.snapshot);
      const { later, askLater } = useLaterWorkflow(document, { id: W, stale, reader, operations });
      const facts = useMemo(() => ({ id: W, name: "Cleaning", owner: null, reader, ownerDeactivated: false, operations, drafts: null, newName: null, later, askLater }), [askLater, later]);
      return <CanvasRecoveryContext.Provider value={{ document, recover: async () => {} }}><WorkflowFactsProvider value={facts}>{stale && <StaleCard changes={[]} />}</WorkflowFactsProvider></CanvasRecoveryContext.Provider>;
    }
    await show(<Canvas />);
    return async () => {
      await act(async () => { await document.request(`/api/recipes/${W}/steps/${S}`, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ parameters: { sql: "SELECT 3 AS n" } }) }); });
      await settle();
    };
  },
};
type Noun = keyof typeof OPEN;
const NOUNS: Noun[] = ["map", "workflow"];
const on = (noun: Noun) => ({ kind: noun, id: noun === "map" ? M : W });
const address = (noun: Noun) => noun === "map" ? `/api/maps/${M}` : `/api/recipes/${W}`;
const part = (noun: Noun) => noun === "map" ? `/api/layers/${L}` : `/api/recipes/${W}/steps/${S}`;

/** The card's words and its buttons. */
const inCards = (tag: string) => page.querySelectorAll("[data-state-card]").flatMap((shown) => [...shown.querySelectorAll(tag)].map((found) => found.textContent.trim()));
const card = () => ({ says: inCards("p"), offers: inCards("button") });
const press = async (label: string) => { await act(async () => { page.querySelectorAll("button").find((b) => b.textContent.trim() === label)!.click(); }); await settle(); };
const NOT_SAVED = "Your last change is not saved.";

const ACTS = {
  "changed it": (noun: Noun) => does("jonas", "PATCH", address(noun), { name: "Renamed" }, on(noun)),
  "removed a part of it": (noun: Noun) => does("jonas", "DELETE", part(noun), undefined, on(noun)),
  "deleted it": (noun: Noun) => does("ada", "DELETE", address(noun), undefined, on(noun)),
  "removed me from the project": () => does("pat", "DELETE", `/api/projects/P/people/${getAccount("mara")!.sqlName}`),
  "made me a Viewer": () => does("pat", "PUT", `/api/projects/P/people/${getAccount("mara")!.sqlName}`, { role: "viewer" }),
};
const SAYS: Record<Noun, Record<keyof typeof ACTS, { says: string; offers: string }>> = {
  map: {
    "changed it": { says: "Jonas saved a newer version of this map", offers: "Reload" },
    "removed a part of it": { says: "Jonas removed the layer “Hotspots”", offers: "Reload" },
    "deleted it": { says: "This map is no longer available", offers: "Go to Maps" },
    "removed me from the project": { says: "This map is no longer available", offers: "Go to Maps" },
    "made me a Viewer": { says: "You can no longer edit this map", offers: "Reload" },
  },
  workflow: {
    "changed it": { says: "Jonas saved a newer version of this workflow", offers: "Reload" },
    // A workflow keeps no record of who removed a step.
    "removed a part of it": { says: "The step “SQL step (cleaned)” was removed", offers: "Reload" },
    "deleted it": { says: "This workflow is no longer available", offers: "Go to Workflows" },
    "removed me from the project": { says: "This workflow is no longer available", offers: "Go to Workflows" },
    "made me a Viewer": { says: "You can no longer edit this workflow", offers: "Reload" },
  },
};

describe.each(NOUNS)("a refused change to a %s, once somebody", (noun) => {
  it.each(Object.keys(ACTS) as (keyof typeof ACTS)[])("%s", async (what) => {
    const change = await OPEN[noun]();
    await ACTS[what](noun);
    await change();
    const { says, offers } = SAYS[noun][what];
    expect(card()).toEqual({ says: [says, NOT_SAVED], offers: [offers] });
  });
});

it("names nobody for a removal that the map's record no longer shows last, least of all who changed it after", async () => {
  const change = await OPEN.map();
  await does("jonas", "DELETE", part("map"), undefined, on("map"));
  await does("ilse", "PATCH", address("map"), { name: "Renamed" }, on("map"));
  await change();
  expect(card()).toEqual({ says: ["The layer “Hotspots” was removed", NOT_SAVED], offers: ["Reload"] });
  expect(page.textContent).not.toMatch(/Ilse|Jonas/);
});

it("names nobody for a removal that somebody else took back and did again", async () => {
  // Jonas removed it first, Ilse last: the record keeps the first of the two.
  const change = await OPEN.map();
  await does("jonas", "DELETE", part("map"), undefined, on("map"));
  for (const way of ["undo", "redo"]) await does("ilse", "POST", `${address("map")}/${way}`, {}, on("map"));
  await change();
  expect(card()).toEqual({ says: ["The layer “Hotspots” was removed", NOT_SAVED], offers: ["Reload"] });
});

it("names nobody for a removal after which its author changed something the record does not keep", async () => {
  const change = await OPEN.map();
  await does("ada", "DELETE", part("map"), undefined, on("map"));
  for (const way of ["undo", "redo"]) await does("ilse", "POST", `${address("map")}/${way}`, {}, on("map"));
  await new Promise((done) => setTimeout(done, 5));
  await does("ada", "POST", `${address("map")}/publish`, {}, on("map"));
  await change();
  expect(card().says[0]).toBe("The layer “Hotspots” was removed");
});

it("says so where the reader removed the layer in another window", async () => {
  const change = await OPEN.map();
  await does("mara", "DELETE", part("map"), undefined, on("map"));
  await change();
  expect(card().says[0]).toBe("You removed the layer “Hotspots” somewhere else");
});

it.each([["map", "/maps", "Go to Maps"], ["workflow", "/workflows", "Go to Workflows"]] as const)("leaves a %s that is gone for the list it stood in", async (noun, href, way) => {
  const change = await OPEN[noun]();
  await ACTS["deleted it"](noun);
  await change();
  await press(way);
  expect(assign.mock.calls).toEqual([[href]]);
  expect(reload).not.toHaveBeenCalled();
});

describe.each(NOUNS)("a %s its owner has open", (noun) => {
  const saved = (): string => noun === "map" ? String((metadataDb().prepare("SELECT visible FROM layers WHERE id = ?").get(L) as { visible: number }).visible)
    : (metadataDb().prepare("SELECT parameters FROM recipe_steps WHERE id = ?").get(S) as { parameters: string }).parameters;
  const members = (person: Person, remove: boolean) => {
    const { id } = on(noun), key = `${remove ? "remove" : "add"}${noun === "map" ? "Maps" : "Recipes"}`;
    return does(person, "PATCH", "/api/projects/P/members", { [key]: [id], expectedRevisions: { [`${noun}:${id}`]: readDocumentRevision(on(noun))!.editRevision } });
  };

  it("saves its next change after the project's owner took it out, and after it was put back", async () => {
    me = "ada";
    const change = await OPEN[noun]();
    const before = saved();
    await members("pat", true);
    await change();
    expect([card(), saved() === before]).toEqual([{ says: [], offers: [] }, false]);
    // The same to herself, from another window.
    await members("ada", false);
    await change();
    expect(card()).toEqual({ says: [], offers: [] });
  });

  it("does not call whoever took it out the one who saved a newer version", async () => {
    me = "ada";
    const change = await OPEN[noun]();
    await does("jonas", "PATCH", address(noun), { name: "Renamed" }, on(noun));
    await members("pat", true);
    await change();
    expect(card()).toEqual({ says: [`A newer version of this ${noun} was saved`, NOT_SAVED], offers: ["Reload"] });
    expect(page.textContent).not.toMatch(/Pat|Jonas/);
  });
});
