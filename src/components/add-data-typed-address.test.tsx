import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AddDataDialog } from "./AddDataDialog";
import { AddLayerCatalog } from "./builder/add-layer/AddLayerCatalog";
import { mountForm } from "./testing/field-host";
import type { UploadQueue } from "./use-upload-queue";

/**
 * What is typed under From URL while the window is open, Add data or a map's
 * Add layer. A look at another source or at the other tab takes the form away,
 * and not what is in it.
 */

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => {} }), usePathname: () => "/data" }));
vi.mock("./shell/use-project-name", () => ({ useProjectName: () => null }));
vi.mock("./use-instance-rules", async (original) => ({ ...(await original<object>()), useStorageFullLine: () => null, useRuleRefusal: () => null }));
vi.mock("next/dynamic", () => ({ default: () => () => null }));
vi.mock("./builder/add-layer/use-catalog-tables", () => ({ useCatalogTables: () => ({ listing: {}, retry: () => {} }) }));
vi.mock("./builder/add-layer/CatalogTableBrowser", () => ({ CatalogTableBrowser: () => null }));
vi.mock("./OverturePane", () => ({ OverturePane: () => <div data-pane="overture" /> }));
vi.mock("./OsmPane", () => ({ OsmPane: () => <div data-pane="osm" /> }));
vi.mock("./connections/PostgisPane", () => ({ PostgisPane: () => <div data-pane="postgis" /> }));

const queue = { entries: [], projectId: null, active: null, settled: false, position: 1, skips: [], batch: 0, matching: null, current: () => ({ matching: null }), registerMatchingGate: () => () => {}, resolveMatching: () => {} } as unknown as UploadQueue;
const ADDRESS = "https://example.org/data/bridges.csv";
let form: ReturnType<typeof mountForm>, answer: (response: Response) => void;

beforeEach(() => {
  form = mountForm();
  Object.assign(form.document.defaultView!, { matchMedia: () => ({ matches: true }) });
  vi.stubGlobal("fetch", vi.fn(() => new Promise((give) => { answer = give; })));
});
afterEach(() => { form.unmount(); vi.unstubAllGlobals(); });

const field = (at: number) => form.one('[role="tabpanel"]').querySelectorAll("input")[at];
const source = (name: string) => form.press(form.all("button").find((b) => b.textContent.startsWith(name))!);
const tab = (name: string) => form.press(form.all('[role="tab"]').find((t) => t.textContent === name)!);

const addData = <AddDataDialog open onClose={() => {}} onTableCreated={() => {}} onPostgisTableCreated={() => {}} uploadQueue={queue} />;
const addLayer = <AddLayerCatalog request={{ kind: "add" }} mapId="m1" onClose={() => {}} createLayer={vi.fn()} onPostgisTableImported={vi.fn()} uploadQueue={queue} />;
const IMPORTS = ["Overture Maps", "OpenStreetMap", "PostGIS"];

describe.each([
  ["in Add data on a phone", 390, 844, addData, IMPORTS],
  ["in Add data in a wide window", 1280, 720, addData, IMPORTS],
  ["in a map's Add layer", 1280, 720, addLayer, ["Tables", "SQL query", ...IMPORTS]],
])("From URL %s", (_, clientWidth, clientHeight, opened, others) => {
  beforeEach(async () => {
    Object.assign(form.document.documentElement, { clientWidth, clientHeight });
    await form.render(opened);
    await tab("From URL");
    await form.typeIn(field(0), ADDRESS);
  });

  it.each(others)("still holds the address and the name after a look at %s", async (other) => {
    await form.typeIn(field(1), "my_bridges");
    await source(other);
    await source("Files");
    expect([field(0).value, field(1).value]).toEqual([ADDRESS, "my_bridges"]);
    // A name of one's own is not written over by the next address.
    await form.typeIn(field(0), "https://example.org/data/tunnels.csv");
    expect(field(1).value).toBe("my_bridges");
  });

  it("still holds it after a look at Upload file", async () => {
    await tab("Upload file");
    await tab("From URL");
    expect([field(0).value, field(1).value]).toEqual([ADDRESS, "bridges"]);
  });

  it("tells of an import that was refused meanwhile, and starts none twice", async () => {
    await form.press(form.button("Import as table"));
    await source("PostGIS");
    await source("Files");
    expect(form.button("Importing…").hasAttribute("disabled")).toBe(true);
    await source("PostGIS");
    answer(Response.json({ error: { code: "fetch_failed", message: "Nothing answers at this address." } }, { status: 502 }));
    await form.settle();
    await source("Files");
    expect(form.one('[role="alert"]').textContent).toContain("Nothing answers at this address.");
    expect(field(0).value).toBe(ADDRESS);
    expect(fetch).toHaveBeenCalledTimes(1);
  });
});
