import { useState } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { accountChanged, closePrivateState, openPrivateState } from "@/components/auth/private-state";
import { LONGEST } from "@/components/auth/typed-text";
import { installStores, readable } from "@/components/testing/browser-store";
import { HostElement } from "@/components/testing/dom-host";
import { mountForm } from "@/components/testing/field-host";
import type { MapWithLayers } from "@/lib/metadata/maps";
import { OPERATIONS, type OperationDef } from "@/lib/operations/catalog";
import { RecipeDrawerHost } from "./host";
import { fittingParameters } from "./operation-form";
import type { AuthorStepPort } from "./use-author-step";
import { useRecipeDrawer } from "./use-recipe-drawer";
import { toolsDoor } from "./ToolsControl";

/**
 * A tool that was filled in is there again after the page was loaded anew, as
 * filled in and not run: a run that went on is not waited for, and none is
 * started by itself.
 */

const TABLES = ["stops", "roads"].map((name) => ({ id: name, name, qualifiedName: name, rowCount: 3, geometryColumn: "geom", geometryType: "POINT", importedAt: "2026-10-01T10:00:00Z" }));
/** The catalog as it has come by now. */
let catalog: OperationDef[] | null = OPERATIONS;
vi.mock("./use-operations", () => ({ useOperations: () => ({ operations: catalog, error: null }), useTableColumns: () => ({ columns: null, error: null }) }));
vi.mock("./use-recipes", () => ({ useRecipes: () => ({ recipes: [], error: null, reload: () => {} }) }));
vi.mock("./use-workspace-tables", () => ({ useWorkspaceTables: () => ({ tables: TABLES, error: null, reload: () => {} }) }));
vi.mock("./recipe-notes", () => ({ registerNotesReload: () => {}, useRecipeNotePublisher: () => {} }));
vi.mock("./use-dry-run", async (original) => ({ ...(await original<typeof import("./use-dry-run")>()), useDryRun: () => ({ state: "ready", preview: PREVIEW }) }));
const PREVIEW = { rowCount: 3, shapeCount: 3, shapeType: "POLYGON", counts: "counted", geometry: "classified", geometryType: "POLYGON", warnings: [] };
vi.mock("./TablePicker", () => ({ TablePicker: ({ value, onPick }: { value: string | null; onPick: (name: string) => void }) => <button onClick={() => onPick("stops")}>{value ?? "Choose a dataset"}</button> }));
interface Run { step: Parameters<AuthorStepPort["author"]>[0]; end: (made: boolean) => void }
const runs: Run[] = [];
vi.mock("./use-author-step", () => ({
  useAuthorStep: (): AuthorStepPort => {
    const [running, setRunning] = useState<string | null>(null);
    return {
      running, failure: null, clearFailure: () => {},
      author: (step) => new Promise((resolve) => {
        setRunning(step.tool);
        runs.push({ step, end: (made) => {
          setRunning(null);
          resolve(made ? { recipeId: "r", stepId: "s", output: { id: "o", name: "around_stops" }, layerId: "made", layerName: "Stops (Buffer)", rows: 3, geometryType: "POLYGON", spatial: true, notice: null, warnings: [], end: null } : null);
        } });
      }),
    };
  },
}));

function Builder({ mapId = "m1" }: { mapId?: string }) {
  const state = useRecipeDrawer();
  const map = { id: mapId, layers: [] } as unknown as MapWithLayers;
  return <>
    <button onClick={toolsDoor({ state, selectedLayerId: null, hidden: false }).press}>Tools door</button>
    <RecipeDrawerHost state={state} map={map} selectedLayerId={null} overlay={false} onWorkspaceChange={() => {}} onLayerMade={() => {}} />
  </>;
}

let form: ReturnType<typeof mountForm>;
let tab: Storage;
beforeEach(() => {
  ({ tab } = installStores());
  openPrivateState("alice", "first");
  runs.length = 0; catalog = OPERATIONS;
  vi.stubGlobal("HTMLElement", HostElement); vi.stubGlobal("Element", HostElement);
  form = mountForm();
});
afterEach(() => { form.unmount(); closePrivateState(); vi.unstubAllGlobals(); });

const press = async (starts: string) => { await form.press(form.all("button").find((b) => b.textContent.startsWith(starts) || b.getAttribute("aria-label") === starts)!); await form.settle(); };
const door = () => press("Tools door");
const distance = () => form.one('[data-param="distance"]');
const name = () => form.one("[data-output-name]");
const value = (of: () => ReturnType<typeof form.one>) => form.props(of()).value;
const tool = () => form.all("[data-parameter-form]").map((it) => it.getAttribute("data-parameter-form"))[0] ?? null;
/** The document goes without a word, and the next one has the tab's store. */
async function reload(mapId?: string) {
  form.document.defaultView!.dispatchEvent({ type: "pagehide" } as never);
  closePrivateState(false);
  await form.render(null);
  openPrivateState("alice", "first");
  await form.render(<Builder mapId={mapId} />);
}
async function fillBuffer() {
  await form.render(<Builder />);
  await door(); await press("Buffer"); await press("Choose a dataset");
  await form.type(distance(), "750");
  await form.type(name(), "around_stops");
}

it("opens on the form that was on screen, with all its values, and runs nothing", async () => {
  await fillBuffer();
  await reload();
  await door();
  expect([tool(), value(distance), value(name)]).toEqual(["buffer", 750, "around_stops"]);
  expect(form.all("button").some((b) => b.textContent === "stops")).toBe(true);
  expect(runs).toHaveLength(0);
  await reload("m2"); await door();
  expect(tool()).toBeNull();
});

it("waits with the form until the catalog says what the tool takes", async () => {
  await fillBuffer();
  catalog = null;
  await reload();
  await door();
  expect([tool(), form.main.textContent.includes("Loading operations")]).toEqual([null, true]);
  catalog = OPERATIONS;
  await form.render(<Builder />);
  expect([tool(), value(distance)]).toEqual(["buffer", 750]);
});

it("opens on the list where the person had gone back to it, and has the form in its tool", async () => {
  await fillBuffer();
  await press("Back to the tools");
  await reload(); await door();
  expect(tool()).toBeNull();
  await press("Buffer");
  expect([value(distance), value(name)]).toEqual([750, "around_stops"]);
});

it("keeps a field that was emptied empty", async () => {
  await fillBuffer();
  await form.type(distance(), "");
  await reload(); await door();
  expect(value(distance)).toBe("");
});

it("is filled in and not run where the end of its run was never heard, and joins no recipe of it", async () => {
  await fillBuffer();
  await press("Run");
  runs[0].step.onRecipe("on its way");
  await reload(); await door();
  expect([tool(), value(distance), runs.length]).toEqual(["buffer", 750, 1]);
  await press("Run");
  expect(runs[1].step.recipeId).toBeNull();
});

const RAN = ["This tool was run before the page was loaded again. Look in the layer list and in Data first: its result may be there already."];
const ran = () => form.all("[data-ran-before]").map((each) => each.textContent);
it("says that it was run, where the end of that run was never heard, until something in it is changed", async () => {
  await fillBuffer();
  await press("Run");
  expect(ran()).toEqual([]);
  // At once: a page can end without another word.
  expect(readable(tab)).toContain("around_stops");
  await reload(); await door();
  expect(ran()).toEqual(RAN);
  // Opened again, and after another reload with nothing changed.
  await form.press(form.one("[data-drawer-dismiss]")); await door();
  expect(ran()).toEqual(RAN);
  await reload(); await door();
  expect(ran()).toEqual(RAN);
  await form.type(distance(), "800");
  expect(ran()).toEqual([]);
  await reload(); await door();
  expect([value(distance), ran()]).toEqual([800, []]);
});

it("says nothing of a run for a form that was not run, or was changed after Run", async () => {
  await fillBuffer();
  await reload(); await door();
  expect(ran()).toEqual([]);
  await press("Run");
  await form.type(distance(), "800");
  await reload(); await door();
  expect([value(distance), ran()]).toEqual([800, []]);
});

it("is kept where another form on the map is too long to be kept", async () => {
  await fillBuffer();
  await press("Back to the tools"); await press("SQL");
  const sql = () => form.one('[data-param="sql"]');
  await form.type(sql(), `SELECT '${"x".repeat(LONGEST)}'`);
  form.document.defaultView!.dispatchEvent({ type: "pagehide" } as never);
  expect(readable(tab)).not.toContain("xxx");
  await reload(); await door();
  expect(tool()).toBeNull();
  await press("Buffer");
  expect([value(distance), value(name)]).toEqual([750, "around_stops"]);
});

it("is out of the tab once its tool has made its result, and with Start fresh, and other tools stay", async () => {
  await fillBuffer();
  await press("Back to the tools"); await press("Centroid"); await form.type(name(), "middles");
  await press("Back to the tools"); await press("Buffer");
  await press("Run");
  runs[0].end(true); await form.settle();
  // At once: a page can end without another word.
  expect(readable(tab)).not.toContain("around_stops");
  expect(readable(tab)).toContain("middles");
  await reload(); await door();
  expect(tool()).toBeNull();
  await press("Centroid");
  expect(value(name)).toBe("middles");
  await press("Start fresh");
  expect(readable(tab)).not.toContain("middles");
  await reload(); await door();
  expect(tool()).toBeNull();
});

it("is out of the tab with the session, and a late end brings nothing back", async () => {
  await fillBuffer();
  await press("Run");
  accountChanged();
  runs[0].end(false); await form.settle();
  form.document.defaultView!.dispatchEvent({ type: "pagehide" } as never);
  expect(readable(tab)).not.toContain("around_stops");
});

it("opens on the list where the tool is gone from the catalog", async () => {
  await fillBuffer();
  catalog = OPERATIONS.filter(({ id }) => id !== "buffer");
  await reload(); await door();
  expect([tool(), form.main.textContent.includes("Centroid")]).toEqual([null, true]);
});

it.each([["text", "buffer"], ["a list", []], ["forms of another shape", { last: "buffer", forms: [{ tool: "buffer" }, null, 4] }]])("opens as ever where the tab holds %s", async (_, text) => {
  tab.setItem('dezfil:typed:alice.first:["m1","tools"]', JSON.stringify({ v: 1, at: 1, text }));
  await form.render(<Builder />);
  await door();
  expect(tool()).toBeNull();
  await press("Buffer");
  expect(value(distance)).not.toBe(750);
});

it("leaves out what the tool has no place for any more, and gives a new field its default", () => {
  const operation = {
    inputs: [{ name: "input" }],
    parameters: [
      { name: "distance", type: "number", default: 500 }, { name: "side", type: "enum", options: ["left", "both"], default: "both" },
      { name: "minutes", type: "number_list", default: [5] }, { name: "carry", type: "field_list" }, { name: "dissolve", type: "boolean", default: false },
    ],
  } as unknown as OperationDef;
  expect(fittingParameters(operation, { input: "stops", distance: "far", side: "right", minutes: [5, "x"], carry: [{ aggregate: "sum", field: "riders" }], gone: 1 }))
    .toEqual({ input: "stops", distance: 500, side: "both", minutes: [5], carry: [{ aggregate: "sum", field: "riders" }], dissolve: false });
  expect(fittingParameters(operation, { distance: null, side: "left", dissolve: true })).toMatchObject({ distance: undefined, side: "left", dissolve: true });
});
