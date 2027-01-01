import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { accountChanged, closePrivateState, openPrivateState } from "../../auth/private-state";
import { writeTyped } from "../../auth/typed-text";
import { installStores, readable } from "../../testing/browser-store";
import { mountForm } from "../../testing/field-host";
import { AddLayerCatalog } from "./AddLayerCatalog";
import { giveUpQuery } from "./query-draft";

/**
 * A query that is being written is there again after the page was loaded anew,
 * as typed and not saved: nothing is sent or run by itself, and what was true
 * of it before, that it was begun from another query, is said again.
 */

vi.mock("./use-catalog-tables", () => ({ useCatalogTables: () => ({ listing: {}, retry: () => {} }) }));
vi.mock("./CatalogTableBrowser", () => ({ CatalogTableBrowser: () => null }));
vi.mock("next/dynamic", () => ({
  default: () => (p: { value: string; onChange: (sql: string) => void }) => <textarea value={p.value} onChange={(e) => p.onChange(e.target.value)} />,
}));
vi.mock("../../UploadZone", () => ({ UploadZone: () => <p>Drop a file</p> }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));

const STORED = "SELECT * FROM berths", TYPED = `${STORED} WHERE deep`, NEWER = `${STORED} WHERE length > 100`;
type Props = Partial<Parameters<typeof AddLayerCatalog>[0]>;
let form: ReturnType<typeof mountForm>;
let tab: Storage;
/** The queries sent to be run. */
let asked: string[];
beforeEach(() => {
  ({ tab } = installStores());
  openPrivateState("alice", "first");
  asked = [];
  vi.stubGlobal("fetch", vi.fn((_path: string, init: { body: string }) => { asked.push((JSON.parse(init.body) as { sql: string }).sql); return new Promise<Response>(() => {}); }));
  form = mountForm();
});
afterEach(() => { form.unmount(); closePrivateState(); vi.unstubAllGlobals(); });

/** The window asked to be closed: its host takes it away. */
let closing = false;
const close = async () => { closing = false; await form.render(null); };
async function show(props: Props = {}) {
  await form.render(
    <AddLayerCatalog request={{ kind: "add" }} mapId="m1" onClose={() => { closing = true; }} createLayer={vi.fn()} onPostgisTableImported={vi.fn()}
      uploadQueue={{ entries: [], active: null, position: 0, skips: [], softNotes: null, add: vi.fn() } as never} {...props} />,
  );
  await form.settle();
}
/** The document goes, without a word to any window on it, and the next one
 * has nothing but the tab's store. */
async function reload(session = "first") {
  form.document.defaultView!.dispatchEvent({ type: "pagehide" } as never);
  closePrivateState(false);
  await close();
  openPrivateState("alice", session);
  asked = [];
}
const editing = (sql = STORED, id = "l1"): Props => ({ request: { kind: "edit", layerId: id, layerName: "Berths", sql } });
const query = () => form.one("textarea");
const written = () => form.props(query()).value;
const name = () => form.all("input").find((field) => field.getAttribute("placeholder") === "Untitled layer")!;
const press = async (starts: string) => { await form.press(form.all("button").find((b) => b.textContent.startsWith(starts) || b.getAttribute("aria-label") === starts)!); await form.settle(); if (closing) await close(); };
const outdated = () => form.all("[data-query-outdated]").length === 1;
async function typeNew() {
  await show();
  await press("SQL query");
  await form.type(query(), TYPED);
  await form.type(name(), "Deep ones");
}

it("has a new layer's query and name again, and runs nothing", async () => {
  await typeNew();
  await reload();
  await show();
  expect([written(), form.props(name()).value]).toEqual([TYPED, "Deep ones"]);
  expect(asked).toEqual([]);
});

it("has it after the window was closed before, and not on another map", async () => {
  await typeNew();
  await press("Close");
  await reload();
  await show({ mapId: "m2" });
  expect(form.all("textarea")).toHaveLength(0);
  await close();
  await show();
  expect(written()).toBe(TYPED);
});

it("has a layer's changed query again, in that layer's window only", async () => {
  await show(editing());
  await form.type(query(), TYPED);
  await reload();
  await show(editing(STORED, "l2"));
  expect(written()).toBe(STORED);
  await close();
  asked = [];
  await show(editing());
  expect([written(), outdated(), asked]).toEqual([TYPED, false, []]);
});

it("says that the layer's query was changed since, also after the page was loaded anew twice", async () => {
  await show(editing());
  await form.type(query(), TYPED);
  await reload();
  await show(editing(NEWER));
  expect([written(), outdated()]).toEqual([TYPED, true]);
  await reload();
  await show(editing(NEWER));
  expect([written(), outdated()]).toEqual([TYPED, true]);
  await press("Start fresh");
  expect([written(), outdated()]).toEqual([NEWER, false]);
  await reload();
  await show(editing(NEWER));
  expect(written()).toBe(NEWER);
});

it("is typed and not saved where the answer to its save never came, and is sent by nobody", async () => {
  const createLayer = vi.fn(() => new Promise<never>(() => {}));
  await show({ createLayer });
  await press("SQL query");
  await form.type(query(), TYPED);
  await press("Add layer");
  expect(createLayer).toHaveBeenCalledOnce();
  await reload();
  await show({ createLayer });
  expect([written(), createLayer.mock.calls.length, asked]).toEqual([TYPED, 1, []]);
  expect(form.all("button").some((b) => b.textContent === "Add layer" && !b.disabled)).toBe(true);
});

const SENT = ["This query was sent before the page was loaded again. Look in the layer list first: its layer may be there already."];
const sentBefore = () => form.all("[data-query-sent]").map((each) => each.textContent);
it("says that it was sent, where the answer never came, until the query is changed", async () => {
  const createLayer = () => new Promise<never>(() => {});
  await typeNew();
  await show({ createLayer });
  await press("Add layer");
  // At once: a page can end without another word.
  expect([readable(tab).includes("deep"), sentBefore()]).toEqual([true, []]);
  await reload(); await show();
  expect(sentBefore()).toEqual(SENT);
  await reload(); await show();
  expect(sentBefore()).toEqual(SENT);
  await form.type(name(), "Shallow ones");
  expect(sentBefore()).toEqual(SENT);
  await form.type(query(), NEWER);
  expect(sentBefore()).toEqual([]);
  await reload(); await show();
  expect([written(), sentBefore()]).toEqual([NEWER, []]);
});

it.each([
  ["was refused", { kind: "rejected", message: "No room." }, []], ["may have been added", { kind: "unconfirmed", message: "No answer." }, SENT],
])("says that it was sent only where it may have arrived: it %s", async (_, outcome, says) => {
  await typeNew();
  await show({ createLayer: async () => outcome as never });
  await press("Add layer");
  expect(form.all("[role=\"alert\"]").map((each) => each.textContent).join()).toContain(outcome.message);
  expect(sentBefore()).toEqual([]);
  await reload(); await show();
  expect([written(), sentBefore()]).toEqual([TYPED, says]);
});

it("says nothing of it for a layer's own query, which makes no second layer", async () => {
  await show({ ...editing(), updateLayer: () => new Promise(() => {}) });
  await form.type(query(), TYPED);
  await press("Update layer");
  await reload();
  await show(editing());
  expect([written(), sentBefore()]).toEqual([TYPED, []]);
});

it("is over where the layer has that very query by now", async () => {
  await show({ ...editing(), updateLayer: () => new Promise(() => {}) });
  await form.type(query(), TYPED);
  await press("Update layer");
  await reload();
  await show(editing(TYPED));
  expect([written(), outdated(), asked]).toEqual([TYPED, false, [TYPED]]);
  expect(readable(tab)).not.toContain("deep");
});

const changeStored = async (props: Props = {}) => { await show({ ...editing(), ...props }); await form.type(query(), TYPED); };
it.each<[string, () => Promise<unknown>, () => Promise<unknown>]>([
  ["Start fresh", typeNew, () => press("Start fresh")],
  ["the layer that was made of it", async () => { await typeNew(); await show({ createLayer: async () => ({ kind: "created" }) as never }); }, () => press("Add layer")],
  ["the update of its layer", () => changeStored({ updateLayer: async () => true }), () => press("Update layer")],
  ["its own text from before", changeStored, () => form.type(query(), STORED)],
  ["the changes that were dropped, with the window closed", async () => { await changeStored(); await close(); }, async () => giveUpQuery("m1", "l1", TYPED)],
])("is out of the tab at once with %s, and stays out", async (_, begins, ends) => {
  await begins();
  writeTyped();
  expect(readable(tab)).toMatch(/deep/i);
  await ends();
  expect(readable(tab)).not.toMatch(/deep/i);
  await reload();
  expect(readable(tab)).not.toMatch(/deep/i);
});

it("is out of the tab with the session, and an answer that comes later brings nothing back", async () => {
  let refuse: (outcome: never) => void = () => {};
  const createLayer = () => new Promise<never>((resolve) => { refuse = resolve; });
  await typeNew();
  await show({ createLayer });
  await press("Add layer");
  accountChanged();
  refuse({ kind: "rejected", message: "No room." } as never);
  await form.settle();
  form.document.defaultView!.dispatchEvent({ type: "pagehide" } as never);
  expect(readable(tab)).not.toMatch(/deep/i);
});

it.each([
  ["another shape", { sql: 4 }], ["a name without its text", { sql: TYPED, seed: null, name: {}, view: "sql", stored: null, begunFrom: null }],
  ["a layer's query where a new one belongs", { sql: TYPED, seed: null, name: { text: "", typed: false }, view: "sql", stored: STORED, begunFrom: STORED }], ["text", "SELECT 1"],
])("opens as ever where the tab holds %s", async (_, text) => {
  tab.setItem('dezfil:typed:alice.first:["m1","query",""]', JSON.stringify({ v: 1, at: 1, text }));
  await show();
  expect(form.main.textContent ?? "").not.toContain("deep");
  await press("SQL query");
  expect(written()).toBe("");
});

it("opens on the layer's query once its changes were dropped, on the same page too", async () => {
  await changeStored();
  await close();
  giveUpQuery("m1", "l1", TYPED);
  await show(editing(NEWER));
  expect(written()).toBe(NEWER);
});

it("keeps what was typed on after the changes that are dropped, on the page and in the tab", async () => {
  const further = `${TYPED} ORDER BY deep`;
  await changeStored();
  await form.type(query(), further);
  await close();
  giveUpQuery("m1", "l1", TYPED);
  await show(editing(NEWER));
  expect(written()).toBe(further);
  await reload();
  giveUpQuery("m1", "l1", TYPED);
  await show(editing(NEWER));
  expect(written()).toBe(further);
});
