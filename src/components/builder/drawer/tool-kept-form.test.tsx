import { useState } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { closePrivateState, openPrivateState } from "@/components/auth/private-state";
import { HostElement } from "@/components/testing/dom-host";
import { mountForm } from "@/components/testing/field-host";
import type { MapWithLayers } from "@/lib/metadata/maps";
import { OPERATIONS } from "@/lib/operations/catalog";
import { RecipeDrawerHost } from "./host";
import type { AuthorOutcome, AuthorStepPort, RunFailure } from "./use-author-step";
import { useRecipeDrawer } from "./use-recipe-drawer";
import { toolsDoor } from "./ToolsControl";
import { ToolDrafts, type FinishedRun, type ToolForm } from "./tool-drafts";

/**
 * A tool that was filled in outlives its panel: closing the panel in any way
 * keeps the values and a run that goes on, and opening it again on the same
 * map shows them and starts nothing.
 */

const TABLES = ["stops", "roads"].map((name) => ({ id: name, name, qualifiedName: name, rowCount: 3, geometryColumn: "geom", geometryType: "POINT", importedAt: "2026-10-01T10:00:00Z" }));
/** The list as it has come by now: none at first. */
let listed: typeof TABLES | null = TABLES;
vi.mock("./use-operations", () => ({ useOperations: () => ({ operations: OPERATIONS, error: null }), useTableColumns: () => ({ columns: null, error: null }) }));
vi.mock("./use-recipes", () => ({ useRecipes: () => ({ recipes: [], error: null, reload: () => {} }) }));
vi.mock("./use-workspace-tables", () => ({ useWorkspaceTables: () => ({ tables: listed, error: null, reload: () => {} }) }));
vi.mock("./recipe-notes", () => ({ registerNotesReload: () => {}, useRecipeNotePublisher: () => {} }));
vi.mock("./use-dry-run", async (original) => ({
  ...(await original<typeof import("./use-dry-run")>()),
  useDryRun: () => ({ state: "ready", preview: PREVIEW }),
}));
const PREVIEW = { rowCount: 3, shapeCount: 3, shapeType: "POLYGON", counts: "counted", geometry: "classified", geometryType: "POLYGON", warnings: [] };
vi.mock("./TablePicker", () => ({ TablePicker: ({ value, onPick }: { value: string | null; onPick: (name: string) => void }) => <button onClick={() => onPick("stops")}>{value ?? "Choose a dataset"}</button> }));
/** Runs that the test ends: they belong to the host, as the real ones do. */
interface Run { step: Parameters<AuthorStepPort["author"]>[0]; end: (outcome: Partial<AuthorOutcome> | null) => void }
const runs: Run[] = [];
vi.mock("./use-author-step", () => ({
  useAuthorStep: (): AuthorStepPort => {
    const [running, setRunning] = useState<string | null>(null);
    const [failure, setFailure] = useState<RunFailure | null>(null);
    return {
      running, failure, clearFailure: () => setFailure(null),
      author: (step) => new Promise((resolve) => {
        setRunning(step.tool);
        runs.push({ step, end: (outcome) => {
          setRunning(null);
          if (!outcome) setFailure({ tool: step.tool, form: step.step.form, end: { kind: "refused", words: "The disk is full." } });
          resolve(outcome && ({ recipeId: "r", stepId: "s", output: { id: "o", name: "stops_buffer" }, layerId: "made", layerName: "Stops (Buffer)", rows: 3, geometryType: "POLYGON", spatial: true, notice: "It is on the map.", warnings: [], end: null, ...outcome }));
        } });
      }),
    };
  },
}));

const made = vi.fn();
function Builder({ mapId = "m1", selected = null }: { mapId?: string; selected?: string | null }) {
  const state = useRecipeDrawer();
  const map = { id: mapId, layers: [{ id: "l1", name: "Stops", sql: "SELECT * FROM stops", filters: [] }, { id: "l2", name: "Roads", sql: "SELECT * FROM roads", filters: [] }] } as unknown as MapWithLayers;
  return (
    <>
      <button onClick={toolsDoor({ state, selectedLayerId: selected, hidden: false }).press}>Tools door</button>
      <RecipeDrawerHost state={state} map={map} selectedLayerId={selected} overlay={false} onWorkspaceChange={() => {}} onLayerMade={made} />
    </>
  );
}

let form: ReturnType<typeof mountForm>;
beforeEach(() => { runs.length = 0; listed = TABLES; made.mockReset(); vi.stubGlobal("HTMLElement", HostElement); vi.stubGlobal("Element", HostElement); form = mountForm(); });
afterEach(() => { form.unmount(); vi.unstubAllGlobals(); closePrivateState(); openPrivateState("alice"); });

const press = async (starts: string) => { await form.press(form.all("button").find((b) => b.textContent.startsWith(starts) || b.getAttribute("aria-label") === starts)!); await form.settle(); };
const door = () => press("Tools door");
const distance = () => form.one('[data-param="distance"]');
const name = () => form.one("[data-output-name]");
const value = (of: () => ReturnType<typeof form.one>) => form.props(of()).value;
const offers = (starts: string) => form.all("button").some((b) => b.textContent.startsWith(starts));
const isOpen = () => form.all("[data-recipe-drawer]").length === 1;
const tool = () => form.all("[data-parameter-form]").map((it) => it.getAttribute("data-parameter-form"))[0] ?? null;
async function fillBuffer() {
  await door();
  await press("Buffer");
  await press("Choose a dataset");
  await form.type(distance(), "750");
  await form.type(name(), "around_stops");
}

it.each([
  ["Escape", async () => { form.document.body.focus?.(); await form.pressKey("Escape"); await form.settle(); }],
  ["the cross", () => press("Close the drawer")],
  ["its own button", door],
])("keeps what was filled in when the panel closes with %s, and opens on it", async (_, close) => {
  await form.render(<Builder />);
  await fillBuffer();
  await close();
  expect(isOpen()).toBe(false);
  await door();
  expect([tool(), value(distance), value(name)]).toEqual(["buffer", 750, "around_stops"]);
  expect(offers("stops")).toBe(true);
  expect(runs).toHaveLength(0);
});

it("keeps a form for each tool, and one for each map", async () => {
  await form.render(<Builder />);
  await fillBuffer();
  await press("Back to the tools");
  await press("Centroid");
  await form.type(name(), "middles");
  await press("Back to the tools");
  await press("Buffer");
  expect([value(distance), value(name)]).toEqual([750, "around_stops"]);
  await door();
  await form.render(<Builder key="other" mapId="m2" />);
  await door();
  expect(tool()).toBeNull();
});

it("opens a tool at its first field, and the list again where it was left", async () => {
  await form.render(<Builder />);
  await door();
  const body = () => form.one("[data-operation-picker], [data-parameter-form]").parentNode as unknown as { scrollTop?: number };
  body().scrollTop = 320;
  await press("Centroid");
  expect(body().scrollTop ?? 0).toBe(0);
  await press("Back to the tools");
  expect(body().scrollTop).toBe(320);
});

it("opens on the list when nothing was filled in, or the person had gone back to it", async () => {
  await form.render(<Builder />);
  await door(); await press("Buffer"); await door(); await door();
  expect(tool()).toBeNull();
  await press("Buffer");
  await form.type(distance(), "750");
  await press("Back to the tools"); await door(); await door();
  expect(tool()).toBeNull();
});

it("starts fresh: the form is as at its first opening, from the layer that is selected now", async () => {
  await form.render(<Builder />);
  await door(); await press("Buffer");
  expect(offers("Start fresh")).toBe(false);
  await form.type(distance(), "750");
  await press("Start fresh");
  expect(value(distance)).not.toBe(750);
  expect(offers("Start fresh")).toBe(false);
  await door();
  await form.render(<Builder selected="l1" />);
  await door(); await press("Buffer");
  expect(offers("stops")).toBe(true);
});

it("fills in the layer's table in a form that was left before the tables were listed", async () => {
  listed = null;
  await form.render(<Builder selected="l1" />);
  await door(); await press("Buffer");
  await form.type(distance(), "750");
  expect(offers("Choose a dataset")).toBe(true);
  await door();
  listed = TABLES;
  await door();
  expect([tool(), value(distance), offers("stops")]).toEqual(["buffer", 750, true]);
});

it("does not put the layer's table in place of one that was chosen instead", async () => {
  await form.render(<Builder selected="l2" />);
  await door(); await press("Buffer");
  await press("roads");
  await door(); await door();
  expect([tool(), offers("stops"), offers("roads")]).toEqual(["buffer", true, false]);
});

it("lets a run go on while the panel is closed, shows it at the next opening, and starts no other", async () => {
  await form.render(<Builder />);
  await fillBuffer();
  await press("Run");
  await door(); await door();
  expect(tool()).toBe("buffer");
  expect(form.one("[data-form-run]").textContent).toBe("Running Buffer…");
  expect(form.one("[data-form-run]").disabled).toBe(true);
  expect(runs).toHaveLength(1);
  runs[0].end({}); await form.settle();
  // The panel that is open now has the end, though another opening asked.
  expect(form.one("[data-success-face]").textContent).toContain("Stops (Buffer)");
  expect(made).toHaveBeenCalledExactlyOnceWith("made");
});

it("shows once what a run made while the panel was closed, and forgets its form", async () => {
  await form.render(<Builder />);
  await fillBuffer();
  await press("Run");
  await door();
  runs[0].end({}); await form.settle();
  await door();
  expect(form.one("[data-success-face]").textContent).toContain("Stops (Buffer)");
  await door(); await door();
  expect([form.all("[data-success-face]").length, tool()]).toEqual([0, null]);
  await press("Buffer");
  expect(value(distance)).not.toBe(750);
});

it.each([
  ["open", async () => {}],
  ["closed", door],
])("keeps what was changed after Run once the run has ended, in a panel that is %s, as the start of the next one", async (_, meanwhile) => {
  await form.render(<Builder />);
  await fillBuffer();
  await press("Run");
  runs[0].step.onRecipe("first");
  await form.type(distance(), "900");
  await form.type(name(), "wider_stops");
  await meanwhile();
  runs[0].end({}); await form.settle();
  if (!isOpen()) await door();
  expect(form.one("[data-success-face]").textContent).toContain("Stops (Buffer)");
  await door(); await door();
  expect([tool(), value(distance), value(name)]).toEqual(["buffer", 900, "wider_stops"]);
  // It is no part of the step that was made.
  await press("Run");
  expect([runs[1].step.recipeId, runs[1].step.step.parameters.distance]).toEqual([null, 900]);
  runs[1].end({}); await form.settle();
  await door(); await door();
  expect(tool()).toBeNull();
});

it("keeps the form of a run that failed, and the next try joins the recipe it left", async () => {
  await form.render(<Builder />);
  await fillBuffer();
  await press("Run");
  runs[0].step.onRecipe("left");
  await door();
  runs[0].end(null); await form.settle();
  await door();
  expect([tool(), value(distance)]).toEqual(["buffer", 750]);
  expect(form.main.textContent).toContain("Buffer");
  await press("Run");
  expect(runs[1].step.recipeId).toBe("left");
  expect(runs[1].step.step.form).toBe(runs[0].step.step.form);
});

it("forgets everything with the account, and a late end brings nothing back", async () => {
  await form.render(<Builder />);
  await fillBuffer();
  await press("Run");
  await door();
  closePrivateState(); openPrivateState("bob");
  runs[0].end({}); await form.settle();
  await door();
  expect([tool(), form.all("[data-success-face]").length]).toEqual([null, 0]);
});

it("does not take a form back that has made its result or was emptied", () => {
  // The page draws a form once more after its end, and it says then how it stands.
  const drafts = new ToolDrafts(), buffer = OPERATIONS.find((one) => one.id === "buffer")!;
  const form = (): ToolForm => ({ form: Symbol("form"), params: { distance: 120 }, name: { text: "ring", typed: true }, pickedLayer: null });
  const run = { made: { tool: "Buffer", table: "ring" } } as FinishedRun;
  const done = form(), emptied = form(), next = form();
  drafts.opens(() => {});
  drafts.keep(buffer, null, done);
  drafts.begins(done.form);
  expect(drafts.ends(done.form, run)).toBe(true);
  drafts.keep(buffer, null, done);
  expect([drafts.of("buffer"), drafts.resume()]).toEqual([null, null]);
  drafts.keep(buffer, null, emptied);
  drafts.drop(emptied.form);
  drafts.keep(buffer, null, emptied);
  expect(drafts.of("buffer")).toBe(null);
  drafts.keep(buffer, null, next);
  expect(drafts.of("buffer")?.form).toBe(next.form);
});
