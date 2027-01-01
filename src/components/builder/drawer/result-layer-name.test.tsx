import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mountForm } from "@/components/testing/field-host";
import { OPERATIONS } from "@/lib/operations/catalog";
import type { TableListing } from "../../api";
import { ParameterForm, type AuthoredStep } from "./ParameterForm";

/** What the layer of a tool's result is called: a table's part of the name
 * reads as words, a layer's is that layer's own name. */

vi.mock("./use-dry-run", async (original) => ({
  ...(await original<typeof import("./use-dry-run")>()),
  useDryRun: () => ready,
}));
const ready = { state: "ready", preview: { rowCount: 3, shapeCount: 3, shapeType: "POLYGON", counts: "counted", geometry: "classified", geometryType: "POLYGON", warnings: [] } };
const pick = vi.hoisted(() => ({ table: (() => {}) as (name: string) => void, layer: (() => {}) as (name: string | null) => void }));
vi.mock("./TablePicker", () => ({
  TablePicker: (props: { onPick: (name: string) => void; onPickContext: (name: string | null) => void }) => {
    pick.table = props.onPick;
    pick.layer = props.onPickContext;
    return null;
  },
}));

const tool = (id: string) => OPERATIONS.find((operation) => operation.id === id)!;
const buffer = tool("buffer");
const tables = [{ id: "t1", name: "collision_hotspots", qualifiedName: "collision_hotspots", rowCount: 3, geometryColumn: "geom", geometryType: "POINT" }] as unknown as TableListing[];
type Origin = Parameters<typeof ParameterForm>[0]["originLayer"];

let form: ReturnType<typeof mountForm>;
beforeEach(() => { form = mountForm(); });
afterEach(() => form.unmount());

const onRun = vi.fn<(step: AuthoredStep) => void>();
async function open(originLayer: Origin, operation = buffer, more: Partial<Parameters<typeof ParameterForm>[0]> = {}) {
  onRun.mockClear();
  await form.render(<ParameterForm operation={operation} tables={tables} recipes={[]} originLayer={originLayer} running={null} failure={null} onRun={onRun} {...more} />);
}
async function run(originLayer: Origin, choose: () => void = () => {}) {
  await open(originLayer);
  choose();
  await form.settle();
  await form.type(form.one('[type="number"]'), "500");
  await form.press(form.one("[data-form-run]"));
  return onRun.mock.calls[0][0].displayName;
}
/** What the form says of the layer it was opened from. */
const note = () => form.all("[data-prefill-note]").map((line) => line.textContent)[0] ?? null;

it("reads the table's part as words", async () => {
  expect(await run(null, () => pick.table("collision_hotspots"))).toBe("Collision hotspots (Buffer)");
});

it("takes the name of the layer it was opened from as it is", async () => {
  expect(await run({ id: "l1", name: "my_layer", sql: "SELECT * FROM collision_hotspots" })).toBe("my_layer (Buffer)");
});

it("takes the name of the layer clicked on the map as it is", async () => {
  expect(await run(null, () => { pick.layer("my_layer"); pick.table("collision_hotspots"); })).toBe("my_layer (Buffer)");
});

it("reads another person's table without its owner's name", async () => {
  tables.push({ ...tables[0], id: "t2", name: "bus_stops", qualifiedName: "jonas.bus_stops", owner: { name: "Jonas Weber", sqlName: "jonas" } } as TableListing);
  expect(await run(null, () => pick.table("jonas.bus_stops"))).toBe("Bus stops (Buffer)");
});

describe("a tool opened from a layer", () => {
  const LAYER = { id: "l1", name: "my_layer", sql: "SELECT * FROM collision_hotspots" };
  beforeEach(() => { if (!tables.some(({ id }) => id === "t3")) tables.push({ ...tables[0], id: "t3", name: "berlin_localities", qualifiedName: "berlin_localities" } as TableListing); });
  /** As the form's own button does it, and then a pick from the list. */
  const change = async (to: string, layer: string | null = null) => {
    pick.layer(null); pick.table("");
    await form.settle();
    if (layer) pick.layer(layer);
    pick.table(to);
    await form.settle();
  };

  it("names the result after another table that was chosen, and no longer says where the input came from", async () => {
    await open(LAYER);
    expect(note()).toBe("Pre-filled from the layer “my_layer”.");
    await change("berlin_localities");
    expect(note()).toBeNull();
    await form.type(form.one('[type="number"]'), "500");
    await form.press(form.one("[data-form-run]"));
    expect(onRun.mock.calls[0][0].displayName).toBe("Berlin localities (Buffer)");
  });

  it("names it after another layer that was clicked, also where that one reads the same table", async () => {
    await open(LAYER);
    await change("collision_hotspots", "the_other");
    await form.type(form.one('[type="number"]'), "500");
    await form.press(form.one("[data-form-run]"));
    expect(onRun.mock.calls[0][0].displayName).toBe("the_other (Buffer)");
  });

  it("names it after the layer again once the layer's table is back", async () => {
    await open(LAYER);
    await change("berlin_localities");
    await change("collision_hotspots");
    expect(note()).toBe("Pre-filled from the layer “my_layer”.");
    await form.type(form.one('[type="number"]'), "500");
    await form.press(form.one("[data-form-run]"));
    expect(onRun.mock.calls[0][0].displayName).toBe("my_layer (Buffer)");
  });

  it("gives the same name when it was closed and is opened again", async () => {
    const onKeep = vi.fn();
    await open(LAYER, buffer, { onKeep });
    await change("berlin_localities");
    await form.type(form.one('[type="number"]'), "500");
    const kept = onKeep.mock.lastCall![0];
    form.unmount(); form = mountForm();
    await open(LAYER, buffer, { kept });
    expect(note()).toBeNull();
    await form.press(form.one("[data-form-run]"));
    expect(onRun.mock.calls[0][0].displayName).toBe("Berlin localities (Buffer)");
  });

  it("names it after the first of two inputs", async () => {
    await open(LAYER, tool("clip"));
    pick.table("berlin_localities");
    await form.settle();
    await form.press(form.one("[data-form-run]"));
    expect(onRun.mock.calls[0][0].displayName).toBe(`my_layer (${tool("clip").label})`);
  });

  it("uses the layer's name for its own query, and not for one that is typed", async () => {
    await open(LAYER, tool("sql_step"));
    expect(note()).toContain("This step will run the layer “my_layer”’s own query");
    await form.press(form.one("[data-form-run]"));
    expect(onRun.mock.calls[0][0]).toMatchObject({ displayName: `my_layer (${tool("sql_step").label})`, fromLayerId: "l1" });
    await form.type(form.one('[data-param="sql"]'), "SELECT * FROM berlin_localities");
    expect(note()).toBeNull();
    await form.press(form.one("[data-form-run]"));
    expect(onRun.mock.lastCall![0]).toMatchObject({ displayName: `Result sql step (${tool("sql_step").label})`, parameters: { name: "result_sql_step" } });
    expect(onRun.mock.lastCall![0]).not.toHaveProperty("fromLayerId");
  });

  it("says that the tool does not take what the layer holds until something else is chosen", async () => {
    const lines = { ...tables[0], id: "t4", name: "tracks", qualifiedName: "tracks", geometryType: null, geometryColumn: null } as unknown as TableListing;
    await open({ id: "l2", name: "Tracks", sql: "SELECT * FROM tracks" }, buffer, { tables: [...tables, lines] });
    expect(note()).toContain("which this tool does not take. Choose the input yourself.");
    pick.table("berlin_localities");
    await form.settle();
    expect(note()).toBeNull();
  });
});
