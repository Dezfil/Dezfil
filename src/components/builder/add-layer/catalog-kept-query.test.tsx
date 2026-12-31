import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { closePrivateState, openPrivateState } from "../../auth/private-state";
import { mountForm } from "../../testing/field-host";
import { AddLayerCatalog } from "./AddLayerCatalog";

/**
 * A query that is being written outlives its window: closing the window in
 * any way keeps the text, the name and a preview that runs, and opening it
 * again on the same map shows them and starts nothing.
 */

vi.mock("./use-catalog-tables", () => ({ useCatalogTables: () => ({ listing: {}, retry: () => {} }) }));
vi.mock("./CatalogTableBrowser", () => ({ CatalogTableBrowser: () => null }));
vi.mock("next/dynamic", () => ({
  default: () => (p: { value: string; onChange: (sql: string) => void }) => <textarea value={p.value} onChange={(e) => p.onChange(e.target.value)} />,
}));
vi.mock("../../UploadZone", () => ({ UploadZone: () => <p>Drop a file</p> }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));

const STORED = "SELECT * FROM berths";
const rows = (rowCount: number) =>
  Response.json({ columns: [{ name: "geom", type: "GEOMETRY" }], rowCount, preview: [], previewTruncated: false, runtimeMs: 4 });

interface Asked { path: string; sql: string; signal: AbortSignal; answer: (response: Response) => void }
let asked: Asked[];
let form: ReturnType<typeof mountForm>;
let open: boolean;
let shown: (props: Partial<Parameters<typeof AddLayerCatalog>[0]>) => Promise<void>;
beforeEach(() => {
  asked = [];
  vi.stubGlobal("fetch", vi.fn((path: string, init: { body: string; signal: AbortSignal }) => new Promise<Response>((answer, fail) => {
    asked.push({ path, sql: (JSON.parse(init.body) as { sql: string }).sql, signal: init.signal, answer });
    init.signal.addEventListener("abort", () => fail(init.signal.reason));
  })));
  form = mountForm();
  const close = () => { open = false; void act(async () => { await form.render(null); }); };
  shown = async (props) => {
    open = true;
    await form.render(
      <AddLayerCatalog request={{ kind: "add" }} mapId="m1" onClose={close} createLayer={vi.fn()} onPostgisTableImported={vi.fn()}
        uploadQueue={{ entries: [], active: null, position: 0, skips: [], softNotes: null, add: vi.fn() } as never} {...props} />,
    );
    await form.settle();
  };
});
afterEach(() => {
  form.unmount();
  closePrivateState(); openPrivateState("alice");
  vi.unstubAllGlobals();
});

const editing = (id = "l1", sql = STORED) => ({ request: { kind: "edit" as const, layerId: id, layerName: "Berths", sql } });
const query = () => form.one("textarea");
const written = () => form.props(query()).value;
const name = () => form.all("input").find((field) => field.getAttribute("placeholder") === "Untitled layer")!;
const press = (starts: string) => form.press(form.all("button").find((b) => b.textContent.startsWith(starts) || b.getAttribute("aria-label") === starts)!);
const says = () => form.one("[data-preview-says]").textContent.trim();
const answer = async (i: number, response: Response) => { asked[i].answer(response); await form.settle(); };
const offers = (label: string) => form.all("button").some((b) => b.textContent === label);

const CLOSES: [string, () => Promise<unknown>][] = [
  ["Escape", async () => { form.one('[role="dialog"]').focus(); await form.pressKey("Escape"); await form.settle(); }],
  ["the cross", async () => { await press("Close"); await form.settle(); }],
  ["a click outside", async () => { const scrim = form.one('[role="dialog"]').parentNode as Parameters<typeof form.props>[0]; await act(async () => form.props(scrim).onMouseDown!({ target: scrim, currentTarget: scrim })); await form.settle(); }],
];

describe.each(CLOSES)("closed with %s", (_, close) => {
  it("keeps a new layer's query and name, and opens on them", async () => {
    await shown({});
    await press("SQL query");
    await form.type(query(), "SELECT 1 AS half");
    await form.type(name(), "Half done");
    await close();
    expect(open).toBe(false);
    await shown({});
    expect(written()).toBe("SELECT 1 AS half");
    expect(form.props(name()).value).toBe("Half done");
    expect(asked).toHaveLength(0);
  });

  it("keeps a layer's changed query, and runs nothing at the next opening", async () => {
    await shown(editing());
    await answer(0, rows(12));
    await form.type(query(), `${STORED} WHERE deep`);
    await close();
    await shown(editing());
    expect(written()).toBe(`${STORED} WHERE deep`);
    expect(asked).toHaveLength(1);
    expect(says()).toBe("Preview ready: 12 rows.");
  });
});

const [, close] = CLOSES[1];

it("lets a preview run on while the window is closed, and shows it at the next opening without starting another", async () => {
  await shown({});
  await press("SQL query");
  await form.type(query(), STORED);
  await press("Run preview");
  await close();
  expect(asked[0].signal.aborted).toBe(false);
  await shown({});
  expect(says()).toBe("Running preview…");
  await close();
  await answer(0, rows(3));
  await shown({});
  expect(says()).toBe("Preview ready: 3 rows.");
  expect(asked).toHaveLength(1);
});

it("lets the run a layer's window began go on too, and shows its rows once before it asks again", async () => {
  await shown(editing());
  await close();
  expect(asked[0].signal.aborted).toBe(false);
  await answer(0, rows(7));
  await shown(editing());
  expect([says(), asked.length]).toEqual(["Preview ready: 7 rows.", 1]);
  await close();
  await shown(editing());
  expect(asked).toHaveLength(2);
});

const NEWER = `${STORED} WHERE length > 100`;
const outdated = () => form.all("[data-query-outdated]").map((line) => line.textContent);

it("opens on the layer's query as it is now where nothing was typed, and runs its preview", async () => {
  await shown(editing());
  await close();
  // The run goes on for the query from before, which nobody would see any more.
  await shown(editing("l1", NEWER));
  expect([written(), asked.map(({ sql }) => sql), asked[0].signal.aborted]).toEqual([NEWER, [STORED, NEWER], true]);
  await answer(1, rows(5));
  expect([says(), outdated()]).toEqual(["Preview ready: 5 rows.", []]);
});

it("keeps what was typed where the layer's query was changed since, and says so until it is given up", async () => {
  await shown(editing());
  await answer(0, rows(12));
  await form.type(query(), `${STORED} WHERE deep`);
  await close();
  for (let opening = 0; opening < 2; opening += 1) {
    await shown(editing("l1", NEWER));
    expect([written(), outdated()]).toEqual([`${STORED} WHERE deep`, ["The layer’s query was changed since you began this one. Start fresh shows the new one."]]);
    if (opening === 0) await close();
  }
  expect(asked).toHaveLength(1);
  await press("Start fresh");
  expect([written(), outdated(), asked.at(-1)!.sql]).toEqual([NEWER, [], NEWER]);
  // Begun from the new one, it is not outdated.
  await form.type(query(), `${NEWER} AND deep`);
  await close();
  await shown(editing("l1", NEWER));
  expect(outdated()).toEqual([]);
});

it("shows the layer's new query in a window that is open with nothing typed, and runs its preview", async () => {
  await shown(editing());
  await answer(0, rows(12));
  await shown(editing("l1", NEWER));
  expect([written(), asked.map(({ sql }) => sql), outdated()]).toEqual([NEWER, [STORED, NEWER], []]);
  await answer(1, rows(5));
  expect(says()).toBe("Preview ready: 5 rows.");
});

it("keeps what is typed in an open window where the layer's query changes, and says so at once", async () => {
  await shown(editing());
  await answer(0, rows(12));
  await form.type(query(), `${STORED} WHERE deep`);
  await shown(editing("l1", NEWER));
  expect([written(), outdated().length, asked.length]).toEqual([`${STORED} WHERE deep`, 1, 1]);
  await press("Start fresh");
  expect([written(), outdated(), asked.at(-1)!.sql]).toEqual([NEWER, [], NEWER]);
});

it("says nothing where the layer has by now what was typed", async () => {
  await shown(editing());
  await form.type(query(), NEWER);
  await close();
  await shown(editing("l1", NEWER));
  expect([written(), outdated()]).toEqual([NEWER, []]);
});

it("keeps one query for each map and each layer", async () => {
  await shown(editing("l1"));
  await form.type(query(), "SELECT 'one'");
  await close();
  await shown(editing("l2"));
  expect(written()).toBe(STORED);
  await close();
  await shown({ ...editing("l1"), mapId: "m2" });
  expect(written()).toBe(STORED);
  await close();
  await shown(editing("l1"));
  expect(written()).toBe("SELECT 'one'");
});

it("starts fresh: a new layer's window is empty, and a layer's opens on its stored query", async () => {
  await shown({});
  await press("SQL query");
  expect(offers("Start fresh")).toBe(false);
  await form.type(query(), "SELECT 1");
  await form.type(name(), "Half done");
  await press("Run preview");
  await press("Start fresh");
  expect([written(), form.props(name()).value, asked[0].signal.aborted]).toEqual(["", "", true]);
  await close();
  await shown({});
  expect(form.main.textContent + form.document.body.textContent).toContain("Drop a file");
  await close();

  await shown(editing());
  await form.type(query(), "SELECT 2");
  await press("Start fresh");
  expect(written()).toBe(STORED);
  expect(asked.at(-1)!.sql).toBe(STORED);
});

it("forgets the query once its layer is added, also when that is heard with the window closed", async () => {
  let added!: (outcome: { kind: "created" }) => void;
  const createLayer = vi.fn(() => new Promise<{ kind: "created" }>((resolve) => { added = resolve; }));
  await shown({ createLayer });
  await press("SQL query");
  await form.type(query(), STORED);
  await press("Run preview");
  await press("Add layer");
  await close();
  // Opened again meanwhile, it is still being added: not a second time.
  await shown({ createLayer });
  expect(form.button("Adding…").disabled).toBe(true);
  // Nobody named it, so the server may number its name.
  expect(createLayer).toHaveBeenCalledExactlyOnceWith("", STORED, { distinctName: true });
  added({ kind: "created" }); await form.settle();
  expect(open).toBe(false);
  // The preview's answer comes after that, and brings nothing back.
  await answer(0, rows(5));
  await shown({ createLayer });
  await press("SQL query");
  expect(written()).toBe("");
});

it("says a failure in the notices when no window shows the query, and beside it at the next opening", async () => {
  const onDismissedOutcome = vi.fn();
  let settle!: (outcome: { kind: "rejected"; message: string }) => void;
  const createLayer = vi.fn(() => new Promise<{ kind: "rejected"; message: string }>((resolve) => { settle = resolve; }));
  await shown({ createLayer, onDismissedOutcome });
  await press("SQL query");
  await form.type(query(), STORED);
  await press("Add layer");
  await close();
  settle({ kind: "rejected", message: "It has no geometry." }); await form.settle();
  expect(onDismissedOutcome).toHaveBeenCalledExactlyOnceWith("It has no geometry.");
  await shown({ createLayer, onDismissedOutcome });
  expect(written()).toBe(STORED);
  expect(form.one('[role="alert"]').textContent).toContain("It has no geometry.");
});

it("forgets the query with the account, and a late answer does not bring it back", async () => {
  await shown({});
  await press("SQL query");
  await form.type(query(), "SELECT 'mine'");
  await press("Run preview");
  await close();
  closePrivateState(); openPrivateState("bob");
  expect(asked[0].signal.aborted).toBe(true);
  asked[0].answer(rows(1)); await form.settle();
  await shown({});
  await press("SQL query");
  expect(written()).toBe("");
});
