import { afterEach, beforeEach, expect, it, vi } from "vitest";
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

const buffer = OPERATIONS.find((operation) => operation.id === "buffer")!;
const tables = [{ id: "t1", name: "collision_hotspots", qualifiedName: "collision_hotspots", rowCount: 3, geometryColumn: "geom", geometryType: "POINT" }] as unknown as TableListing[];
type Origin = Parameters<typeof ParameterForm>[0]["originLayer"];

let form: ReturnType<typeof mountForm>;
beforeEach(() => { form = mountForm(); });
afterEach(() => form.unmount());

async function run(originLayer: Origin, choose: () => void = () => {}) {
  const onRun = vi.fn<(step: AuthoredStep) => void>();
  await form.render(<ParameterForm operation={buffer} tables={tables} recipes={[]} originLayer={originLayer} running={null} failure={null} onRun={onRun} />);
  choose();
  await form.settle();
  await form.type(form.one('[type="number"]'), "500");
  await form.press(form.one("[data-form-run]"));
  return onRun.mock.calls[0][0].displayName;
}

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
