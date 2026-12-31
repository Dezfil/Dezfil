import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AddDataDialog } from "./AddDataDialog";
import { mountForm } from "./testing/field-host";
import type { UploadQueue } from "./use-upload-queue";

/**
 * What is typed under From URL while the window is open. A look at another
 * source or at the other tab takes the form away, and not what is in it.
 */

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => {} }), usePathname: () => "/data" }));
vi.mock("./shell/use-project-name", () => ({ useProjectName: () => null }));
vi.mock("./use-instance-rules", async (original) => ({ ...(await original<object>()), useStorageFullLine: () => null, useRuleRefusal: () => null }));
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

describe.each([["a phone", 390, 844], ["a wide window", 1280, 720]])("From URL on %s", (_, clientWidth, clientHeight) => {
  beforeEach(async () => {
    Object.assign(form.document.documentElement, { clientWidth, clientHeight });
    await form.render(<AddDataDialog open onClose={() => {}} onTableCreated={() => {}} onPostgisTableCreated={() => {}} uploadQueue={queue} />);
    await tab("From URL");
    await form.typeIn(field(0), ADDRESS);
  });

  it.each(["Overture Maps", "OpenStreetMap", "PostGIS"])("still holds the address and the name after a look at %s", async (other) => {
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
