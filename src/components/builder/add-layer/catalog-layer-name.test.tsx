import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { TableListing } from "../../api";
import { closePrivateState } from "../../auth/private-state";
import { mountForm } from "../../testing/field-host";
import { AddLayerCatalog } from "./AddLayerCatalog";

/** The layer's name in Add layer: filled in readably from the table picked,
 * left alone from the moment a person types one, and numbered where a layer of
 * the map has it already. */

const table = (name: string) =>
  ({ id: name, name, qualifiedName: name, projectIds: [], source: "upload", geometryColumn: "geom", geometryType: "POINT", rowCount: 3 }) as unknown as TableListing;
const OFFERED = ["collision_hotspots", "wf_district_rates", "t2024_roads"].map(table);

vi.mock("./use-catalog-tables", () => ({ useCatalogTables: () => ({
  listing: { world: { projects: [], all: OFFERED }, worldError: null, offered: OFFERED, offeredError: null, onRetry: () => {} },
  retry: () => {},
}) }));
vi.mock("../drawer/use-recipes", () => ({ useRecipes: () => ({ recipes: [], error: null, reload: () => {} }) }));
vi.mock("../../ui/Dialog", () => ({ Dialog: ({ children }: { children: React.ReactNode }) => <div>{children}</div> }));
vi.mock("../../scope/ScopeFilter", () => ({ ScopeFilter: () => null }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));

let form: ReturnType<typeof mountForm>;
const createLayer = vi.fn(async () => ({ kind: "rejected" as const, message: "Not now." }));
beforeEach(async () => {
  createLayer.mockClear();
  form = mountForm();
  await form.render(
    <AddLayerCatalog request={{ kind: "add" }} onClose={() => {}} createLayer={createLayer} onPostgisTableImported={vi.fn()}
      uploadQueue={{ entries: [], active: null, position: 0, skips: [], softNotes: null, add: vi.fn() } as never} mapId="m1" layerNames={["Berths", "Wf district rates"]} />,
  );
  await form.press(form.all("button").find((b) => b.textContent.startsWith("Tables"))!);
});
// A name typed here is kept with the query being written: each case starts without.
afterEach(() => { form.unmount(); closePrivateState(); });

const field = () => form.one('[placeholder="Layer name"]');
const named = () => String(form.props(field()).value);
const pick = (name: string) => form.press(form.one(`[aria-label="${name}"]`));

it("reads as words, and follows the next table picked", async () => {
  await pick("collision_hotspots");
  expect(named()).toBe("Collision hotspots");
  await pick("t2024_roads");
  expect(named()).toBe("T2024 roads");
  await form.press(form.button("Add layer"));
  expect(createLayer).toHaveBeenLastCalledWith("T2024 roads", "SELECT * FROM t2024_roads", { writtenIn: { kind: "console" }, distinctName: true });
});

it("stays as typed when another table is picked", async () => {
  await pick("collision_hotspots");
  await form.type(field(), "Where it happens");
  await pick("wf_district_rates");
  expect(named()).toBe("Where it happens");
  await form.press(form.button("Add layer"));
  expect(createLayer).toHaveBeenLastCalledWith("Where it happens", "SELECT * FROM wf_district_rates", { writtenIn: { kind: "console" }, distinctName: false });
});

it("stays as typed where a table picked in between has the same name", async () => {
  await pick("collision_hotspots");
  await form.type(field(), "Wf district rates");
  await pick("wf_district_rates");
  await pick("t2024_roads");
  expect(named()).toBe("Wf district rates");
});

it("follows the next table picked again once the field was emptied", async () => {
  await pick("collision_hotspots");
  await form.type(field(), "Where it happens");
  await form.type(field(), "");
  await pick("t2024_roads");
  expect(named()).toBe("T2024 roads");
});

it("falls back on the readable name when the field was emptied", async () => {
  await pick("wf_district_rates");
  await form.type(field(), "");
  await form.press(form.button("Add layer"));
  expect(createLayer).toHaveBeenLastCalledWith("Wf district rates 2", "SELECT * FROM wf_district_rates", { writtenIn: { kind: "console" }, distinctName: true });
});

it("has the next number where a layer of the map took the table's name", async () => {
  await pick("wf_district_rates");
  expect(named()).toBe("Wf district rates 2");
  await form.press(form.button("Add layer"));
  expect(createLayer).toHaveBeenLastCalledWith("Wf district rates 2", "SELECT * FROM wf_district_rates", { writtenIn: { kind: "console" }, distinctName: true });
});

it("is kept as typed, also where a layer of the map has that name", async () => {
  await pick("collision_hotspots");
  await form.type(field(), "Berths");
  await form.press(form.button("Add layer"));
  expect(createLayer).toHaveBeenLastCalledWith("Berths", "SELECT * FROM collision_hotspots", { writtenIn: { kind: "console" }, distinctName: false });
});

it("has its number again after Escape, and goes on following the table picked", async () => {
  await pick("wf_district_rates");
  await form.typeIn(field(), "Where it happens");
  expect(await form.pressKey("Escape")).toBe(true);
  expect(named()).toBe("Wf district rates 2");
  await pick("t2024_roads");
  expect(named()).toBe("T2024 roads");
});
