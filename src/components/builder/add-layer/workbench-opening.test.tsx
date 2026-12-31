import { StrictMode } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { TableListing } from "../../api";
import { closePrivateState, openPrivateState } from "../../auth/private-state";
import { mountForm } from "../../testing/field-host";
import { AddLayerCatalog } from "./AddLayerCatalog";

/**
 * Edit source opens on the layer's data: the stored query runs once, by
 * itself, and a run nobody waits for any more is broken off without a word.
 * What outlives the window is in catalog-kept-query.test.tsx.
 */

const HARBOURS = { id: "h", name: "harbours", qualifiedName: "harbours" } as unknown as TableListing;
vi.mock("./use-catalog-tables", () => ({ useCatalogTables: () => ({ listing: {}, retry: () => {} }) }));
vi.mock("./CatalogTableBrowser", () => ({
  CatalogTableBrowser: ({ onPick }: { onPick: (t: TableListing) => void }) => <button onClick={() => onPick(HARBOURS)}>harbours</button>,
}));
vi.mock("next/dynamic", () => ({
  default: () => (p: { value: string; onChange: (sql: string) => void }) => <textarea value={p.value} onChange={(e) => p.onChange(e.target.value)} />,
}));
vi.mock("../../ui/Dialog", () => ({ Dialog: ({ children }: { children: React.ReactNode }) => <div>{children}</div> }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));

const STORED = "SELECT * FROM berths";
const NOTHING_RUN = "Run the preview to see the result here.";
const rows = (rowCount: number) =>
  Response.json({ columns: [{ name: "geom", type: "GEOMETRY" }], rowCount, preview: [], previewTruncated: false, runtimeMs: 4 });
const refusal = () => Response.json({ error: { code: "sql_error", message: "It cannot be read." } }, { status: 400 });

interface Asked { sql: string; writtenIn: unknown; signal: AbortSignal; answer: (response: Response) => void }
let asked: Asked[];
let form: ReturnType<typeof mountForm>;
beforeEach(() => {
  asked = [];
  // As fetch does: it answers when the server does, and fails as soon as it is broken off.
  vi.stubGlobal("fetch", vi.fn((_: string, init: { body: string; signal: AbortSignal }) => new Promise<Response>((answer, fail) => {
    asked.push({ ...(JSON.parse(init.body) as { sql: string; writtenIn: unknown }), signal: init.signal, answer });
    init.signal.addEventListener("abort", () => fail(init.signal.reason));
  })));
  form = mountForm();
});
afterEach(() => {
  form.unmount();
  closePrivateState(); openPrivateState("alice");
  vi.unstubAllGlobals();
});

const edit = (
  <AddLayerCatalog request={{ kind: "edit", layerId: "l1", layerName: "Berths", sql: STORED }} onClose={() => {}} createLayer={vi.fn()}
    onPostgisTableImported={vi.fn()} uploadQueue={{} as never} mapId="m1" />
);
const text = () => form.main.textContent;
const says = () => form.one("[data-preview-says]").textContent.trim();
const answer = async (i: number, response: Response) => { asked[i].answer(response); await form.settle(); };
const run = () => form.press(form.all("button").find((b) => b.textContent.startsWith("Run preview"))!);

it("runs the stored query once, in the map's own SQL, and shows its rows", async () => {
  await form.render(edit);
  expect(text()).toContain("The map changes when you press Update layer");
  expect(asked.map(({ sql, writtenIn }) => ({ sql, writtenIn }))).toEqual([{ sql: STORED, writtenIn: { kind: "map", id: "m1" } }]);
  expect(says()).toBe("Running preview…");
  await answer(0, rows(12));
  expect(says()).toBe("Preview ready: 12 rows.");
  expect(text()).toContain("12 rows1 columns");
  expect(text()).not.toContain("Edited since this ran");
  expect(asked).toHaveLength(1);
});

it("runs nothing that is typed or picked meanwhile, and says that the rows are older", async () => {
  await form.render(edit);
  await form.press(form.button("harbours"));
  expect(form.props(form.one("textarea")).value).toBe("SELECT * FROM harbours");
  await form.type(form.one("textarea"), "SELECT 1");
  await answer(0, rows(12));
  expect(asked).toHaveLength(1);
  expect(asked[0].signal.aborted).toBe(false);
  expect(text()).toContain("Edited since this ran");
});

it("starts anew with Run preview, and the older run is broken off without a word", async () => {
  await form.render(edit);
  await form.type(form.one("textarea"), "SELECT * FROM piers");
  await run();
  await form.settle();
  expect(asked.map(({ sql, signal }) => [sql, signal.aborted])).toEqual([[STORED, true], ["SELECT * FROM piers", false]]);
  expect(says()).toBe("Running preview…");
  expect(form.all("[role=\"alert\"]")).toHaveLength(0);
  await answer(1, rows(3));
  expect(says()).toBe("Preview ready: 3 rows.");
});

it("runs the stored query again at the next opening once its rows were seen", async () => {
  await form.render(edit);
  await answer(0, rows(12));
  await form.render(null);
  await form.render(edit);
  expect(asked.map(({ sql, signal }) => [sql, signal.aborted])).toEqual([[STORED, false], [STORED, false]]);
});

it("runs nothing by itself in Add layer", async () => {
  await form.render(
    <AddLayerCatalog request={{ kind: "add" }} onClose={() => {}} createLayer={vi.fn()} onPostgisTableImported={vi.fn()} uploadQueue={{ entries: [], active: null, position: 0, skips: [], softNotes: null, add: vi.fn() } as never} mapId="m1" />,
  );
  await form.press(form.all("button").find((b) => b.textContent.startsWith("SQL query"))!);
  await form.type(form.one("textarea"), STORED);
  expect(asked).toHaveLength(0);
  expect(text()).toContain(NOTHING_RUN);
  await run();
  expect(asked).toHaveLength(1);
  expect(text()).not.toContain(NOTHING_RUN);
});

it("gives the note Run preview gives when it fails, and once that is closed says what to do", async () => {
  await form.render(edit);
  await answer(0, refusal());
  expect(form.one("[role=\"alert\"]").textContent).toContain("It cannot be read.");
  expect(text()).not.toContain(NOTHING_RUN);
  await form.press(form.button("Dismiss"));
  expect(form.all("[role=\"alert\"]")).toHaveLength(0);
  expect(text()).toContain(NOTHING_RUN);
});

it("waits for one run alone where React mounts twice", async () => {
  await form.render(<StrictMode>{edit}</StrictMode>);
  expect(asked.filter(({ signal }) => !signal.aborted)).toHaveLength(1);
  await answer(asked.length - 1, rows(2));
  expect(says()).toBe("Preview ready: 2 rows.");
});
