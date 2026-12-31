import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { TableListing } from "../api";
import { installDomHost, type HostElement } from "../testing/dom-host";
import { SqlConsole } from "./SqlConsole";
import { SQL_KEYS } from "./sql-storage";

/**
 * The SQL page in a window of a phone's size: its three parts are tabs, each
 * with the whole screen. A tab only shows and hides. What is typed, a query
 * that runs and its result stay where they are, under any tab and as the
 * phone is turned.
 */

const editor = vi.hoisted(() => ({
  mounted: 0,
  now: null as unknown as { value: string; wrap?: boolean; textSize?: number; onChange: (text: string) => void; onRun: (sql: string, meta?: { selection: boolean; from: number }) => void },
}));
vi.mock("next/dynamic", async () => {
  const { useEffect } = await import("react");
  return { default: () => function Editor(props: typeof editor.now & { handleRef: { current: unknown }; onReady: () => void }) {
    editor.now = props;
    const { handleRef, onReady } = props;
    useEffect(() => {
      editor.mounted++;
      handleRef.current = {
        replaceAll: (text: string) => editor.now.onChange(text),
        insertAtCursor: (text: string) => editor.now.onChange(editor.now.value + text),
        getSelectionRange: () => null,
      };
      onReady();
      return () => { handleRef.current = null; };
      // As the real editor, which keeps its handle while the page draws again.
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [handleRef]);
    return null;
  } };
});
const table = (name: string): TableListing =>
  ({ id: name, name, qualifiedName: name, owner: { name: "Jonas Weber", sqlName: "jonas_weber" }, geometryColumn: null, geometryType: null, rowCount: 3, sizeBytes: 1 }) as unknown as TableListing;
const tables = [table("trips"), table("roads")];
vi.mock("./use-table-listing", () => ({ useTableListing: () => ({ state: { status: "ready", value: tables }, refresh: () => {}, retry: () => {} }) }));
vi.mock("./use-schema-inventory", () => ({ useSchemaInventory: () => ({ completion: { tables: {} }, get: () => undefined, columnsOf: () => [], progress: { ready: 0, failed: 0, total: 0 }, invalidate: () => {} }) }));
const assistant = vi.hoisted(() => ({ mounted: 0, gone: 0 }));
vi.mock("./SqlAssistantHost", async () => {
  const { useEffect } = await import("react");
  return { useSqlAssistant: () => ({ docked: false, offset: 0 }), SqlAssistantHost: function Host() {
    useEffect(() => { assistant.mounted++; return () => { assistant.gone++; }; }, []);
    return <aside aria-label="Assistant" />;
  } };
});
vi.mock("./use-console-splits", () => ({ useConsoleSplits: () => ({ paneWidth: 342, editorHeight: 260, hydrate: () => {}, startDrag: () => {} }) }));
vi.mock("../shell/use-header-reach", () => ({ useHeaderReach: () => {} }));
vi.mock("../use-upload-queue", () => ({ useUploadQueue: () => ({ dismiss: () => {} }) }));
vi.mock("../AddDataDialog", () => ({ AddDataDialog: () => null }));
vi.mock("../AddToMapDialog", () => ({ AddToMapDialog: () => null }));
vi.mock("next/link", () => ({ default: (props: React.ComponentProps<"a">) => <a {...props} /> }));
vi.mock("./use-anchored", () => ({ useAnchored: () => ({ top: 0, left: 0 }) }));
vi.mock("./ResultMap", () => ({ ResultMap: () => null }));
const snippets = vi.hoisted(() => ({ pick: null as unknown as (sql: string) => void }));
vi.mock("./SnippetsMenu", () => ({ SnippetsMenu: (props: { onPick: (sql: string) => void }) => { snippets.pick = props.onPick; return null; } }));
vi.mock("../builder/drawer/use-recipes", () => ({ useRecipes: () => ({ recipes: [] }) }));
vi.mock("../scope/use-scope-world", () => ({ readProjectsDirectory: async () => [] }));

let host: ReturnType<typeof installDomHost>, root: ReturnType<typeof createRoot> | null, kept: Map<string, string>;
let entry: { state: unknown };
/** Answers the query that waits, or refuses it when it was cancelled. */
let answer: ((rows: number) => Promise<void>) | null = null;
let signals: AbortSignal[] = [];

const size = (width: number, height: number) => Object.assign(host.document.documentElement, { clientWidth: width, clientHeight: height });
const resized = (width: number, height: number) => {
  size(width, height);
  return act(async () => { host.window.dispatchEvent({ type: "resize" } as never); });
};
const open = async () => {
  root = createRoot(host.document.body as unknown as Element);
  await act(async () => { root!.render(<SqlConsole />); });
};
const close = () => { act(() => root?.unmount()); root = null; };

beforeEach(() => {
  editor.mounted = 0;
  Object.assign(assistant, { mounted: 0, gone: 0 });
  answer = null;
  signals = [];
  host = installDomHost();
  size(390, 844);
  entry = { state: { __NA: true } };
  Object.assign(host.window, {
    innerWidth: 390, innerHeight: 844, location: { search: "" }, matchMedia: () => ({ matches: true }),
    history: { get state() { return entry.state; }, replaceState: (state: unknown) => { entry.state = structuredClone(state); }, back: () => {} },
  });
  kept = new Map();
  vi.stubGlobal("CSS", { escape: (text: string) => text });
  vi.stubGlobal("localStorage", { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => void kept.set(key, value), removeItem: (key: string) => void kept.delete(key) });
  vi.stubGlobal("fetch", vi.fn(async (url: string, { signal }: RequestInit = {}) => url !== "/api/query" ? Response.json({}) : new Promise((give, refuse) => {
    signals.push(signal!);
    signal!.addEventListener("abort", () => refuse(new Error("aborted")));
    answer = (rows) => act(async () => {
      give(Response.json({ columns: [{ name: "n", type: "INTEGER" }], preview: Array.from({ length: rows }, (_, n) => ({ n })), rowCount: rows, previewTruncated: false, runtimeMs: 1 }));
      await new Promise((settled) => setTimeout(settled, 0));
    });
  })));
});
afterEach(() => { vi.useRealTimers(); close(); host.uninstall(); vi.unstubAllGlobals(); });

const find = (selector: string) => host.document.body.querySelectorAll(selector);
const strip = () => find('[role="tablist"]').find((s) => s.getAttribute("aria-label") === "SQL");
const tabs = () => strip()?.querySelectorAll('[role="tab"]') ?? [];
const nameOf = (el: HostElement) => (el.getAttribute("aria-label") ?? el.textContent).trim();
const tab = (name: string) => tabs().find((t) => nameOf(t).startsWith(name))!;
const chosen = () => tabs().filter((t) => t.getAttribute("aria-selected") === "true").map(nameOf).join();
const panel = (name: string) => host.document.getElementById(tab(name).getAttribute("aria-controls")!)!;
const shown = () => ["Sources", "Query", "Results"].filter((name) => panel(name).hasAttribute("data-open"));
const press = (el: HostElement | undefined) => act(async () => { el!.click(); });
const button = (within: HostElement, name: string) => within.querySelectorAll("button").find((b) => nameOf(b).startsWith(name));
const rows = () => panel("Results").querySelectorAll("tbody")[0]?.querySelectorAll("tr") ?? [];
const type = (text: string) => act(async () => { editor.now.onChange(text); });
const later = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

describe("the SQL page on a phone", () => {
  it("shows one part at a time, each under its tab, and leaves the assistant out", async () => {
    await open();
    expect(tabs().map(nameOf)).toEqual(["Sources, 2 tables", "Query", "Results"]);
    expect([chosen(), shown()]).toEqual(["Query", ["Query"]]);
    expect(host.document.body.getAttribute("data-phone-page")).toBe("whole");
    for (const name of ["Sources", "Query", "Results"]) {
      expect(panel(name).getAttribute("role")).toBe("tabpanel");
      expect(panel(name).getAttribute("aria-labelledby")).toBe(tab(name).id);
    }
    await press(tab("Sources"));
    expect([chosen(), shown()]).toEqual(["Sources, 2 tables", ["Sources"]]);
    expect(find('[aria-label="Assistant"]')).toHaveLength(0);
    expect(find('[role="separator"]')).toHaveLength(0);
  });

  it("opens Results for every way to run", async () => {
    await open();
    await type("SELECT 1");
    const ways: [string, () => Promise<unknown>][] = [
      ["the keys in the editor", () => act(async () => { editor.now.onRun("SELECT 1"); })],
      ["Run query", () => press(button(panel("Query"), "Run query"))],
      ["Open as SQL", async () => { await press(find('[data-name="trips"]')[0]); await press(button(panel("Results"), "Open as SQL")); }],
      ["Run again", async () => { await press(find('[id="sql-pane-tab-history"]')[0]); await press(button(panel("Sources"), "Run again")); }],
    ];
    for (const [way, go] of ways) {
      await press(tab("Query"));
      await go();
      expect(shown(), way).toEqual(["Results"]);
      expect(chosen(), way).toBe("Results, running");
      await answer!(3);
      expect(chosen(), way).toBe("Results, 3 rows");
    }
    expect(signals).toHaveLength(ways.length);
  });

  it("says in Results that the query runs, and cancels it there", async () => {
    vi.useFakeTimers();
    await open();
    await type("SELECT 1");
    await press(button(panel("Query"), "Run query"));
    // A quick query flashes no sign.
    expect(button(panel("Results"), "Cancel")).toBeUndefined();
    await later(400);
    expect(panel("Results").textContent).toContain("Running");
    await press(button(panel("Results"), "Cancel"));
    expect(signals[0].aborted).toBe(true);
    expect(chosen()).toBe("Results");
    expect(panel("Results").querySelectorAll('[role="status"]').map((s) => s.textContent)).toContain("Cancelled.");
  });

  it("keeps the text, the running query and its result under every tab, and as the phone is turned", async () => {
    await open();
    await type("SELECT n FROM trips");
    await press(button(panel("Query"), "Run query"));
    await press(tab("Sources"));
    await resized(844, 390);
    expect([chosen(), shown()]).toEqual(["Sources, 2 tables", ["Sources"]]);
    await resized(1280, 720);
    expect(strip()).toBeUndefined();
    expect(host.document.body.hasAttribute("data-phone-page")).toBe(false);
    await resized(390, 844);
    // Turning it and looking elsewhere stopped nothing.
    expect(signals[0].aborted).toBe(false);
    await answer!(2);
    expect(shown()).toEqual(["Sources"]);
    await press(tab("Results"));
    expect(rows()).toHaveLength(2);
    await press(tab("Query"));
    expect(editor.now.value).toBe("SELECT n FROM trips");
    expect(editor.mounted).toBe(1);
  });

  it("wraps the lines in text that no phone zooms in on, and is as the instance says in a wide window", async () => {
    await open();
    expect(editor.now).toMatchObject({ wrap: true, textSize: 16 });
    await resized(1280, 720);
    expect(editor.now).toMatchObject({ wrap: false, textSize: 12 });
  });

  it("shows a picked table in Results, and puts its name into the query", async () => {
    await open();
    await type("SELECT * FROM ");
    await press(tab("Sources"));
    await press(find('[data-name="roads"]')[0]);
    expect(shown()).toEqual(["Results"]);
    expect(panel("Results").textContent).toContain("Preview");
    await press(button(panel("Results"), "Insert name"));
    expect(shown()).toEqual(["Query"]);
    expect(editor.now.value).toBe('SELECT * FROM "roads"');
  });

  it("opens an old query in Query", async () => {
    kept.set(SQL_KEYS.history, JSON.stringify([{ id: "a", sql: "SELECT 7", at: new Date().toISOString(), ok: true, rows: 1, ms: 1, code: null, tables: [] }]));
    await open();
    await press(tab("Sources"));
    await press(find('[id="sql-pane-tab-history"]')[0]);
    await press(find("[data-history-card]")[0]);
    expect([shown(), editor.now.value]).toEqual([["Query"], "SELECT 7"]);
    expect(signals).toEqual([]);
  });

  it("has the chosen tab again after Back, but no empty Results", async () => {
    await open();
    await press(tab("Sources"));
    close();
    await open();
    expect(shown()).toEqual(["Sources"]);
    // What the router keeps of the entry stays with it.
    expect(entry.state).toMatchObject({ __NA: true });
    await press(tab("Results"));
    close();
    await open();
    expect(shown()).toEqual(["Query"]);
  });

  it("puts the focus on the open tab where the part that had it was closed", async () => {
    await open();
    await type("SELECT 1");
    const run = button(panel("Query"), "Run query")!;
    run.focus();
    await press(run);
    expect(host.document.activeElement?.id).toBe(tab("Results").id);
  });

  it("leaves nothing of a closed part to be pressed, and nothing of any part in a wide window", async () => {
    await open();
    const reached = () => ["Sources", "Query", "Results"].filter((name) => !panel(name).hasAttribute("inert"));
    expect(reached()).toEqual(["Query"]);
    await press(tab("Results"));
    expect(reached()).toEqual(["Results"]);
    await resized(1280, 720);
    expect(find("[data-part]").map((part) => part.hasAttribute("inert"))).toEqual([false, false, false]);
  });

  it("takes the focus out of a part that was closed, also where the tabs are not drawn", async () => {
    await open();
    await type("SELECT 1");
    const run = button(panel("Query"), "Run query")!;
    run.focus();
    // On its side with the keyboard up a phone has no room for the tabs, and
    // what is not drawn takes no focus.
    tab("Results").focus = () => {};
    await press(run);
    expect(host.document.activeElement).toBeNull();
  });

  it("has the way back, and is as it was in a wide window", async () => {
    await open();
    expect(find('[aria-label="Back"]')[0].getAttribute("href")).toBe("/");
    await resized(1280, 720);
    expect(find('[aria-label="Back"]')).toHaveLength(0);
    expect(find('[aria-label="Assistant"]')).toHaveLength(1);
    expect(find('[role="separator"]')).toHaveLength(2);
    expect(find('[role="tabpanel"]')).toHaveLength(0);
  });

  it("keeps an assistant that was there out of sight, so that its answer goes on", async () => {
    size(1280, 720);
    await open();
    await resized(390, 844);
    expect(assistant).toEqual({ mounted: 1, gone: 0 });
    expect(find('[aria-label="Assistant"]')[0].closest("[inert]")?.hasAttribute("hidden")).toBe(true);
    await resized(1280, 720);
    expect(assistant).toEqual({ mounted: 1, gone: 0 });
    expect(find('[aria-label="Assistant"]')[0].closest("[inert]")).toBeNull();
  });
});

describe("a query that another one takes the place of", () => {
  const TYPED = "SELECT name FROM trips WHERE late";
  const RAN = { id: "a", sql: "SELECT 7", at: new Date().toISOString(), ok: true, rows: 1, ms: 1, code: null, tables: [] };
  const keepRun = (...more: (typeof RAN)[]) => kept.set(SQL_KEYS.history, JSON.stringify([RAN, ...more]));
  const history = async () => { await press(tab("Sources")); await press(find('[id="sql-pane-tab-history"]')[0]); };
  /** The line and its button in the part on screen. */
  const told = () => panel(shown()[0]).querySelectorAll("[data-replaced]").map((line) => line.textContent.trim()).join();
  const atTable = (name: string) => Object.assign((host.window as unknown as { location: object }).location, { search: `?table=${name}` });
  /** The table of the address is opened a moment after the page. */
  const opened = () => act(async () => { await new Promise((next) => setTimeout(next, 5)); });
  const undo = () => press(button(panel(shown()[0]), "Undo"));
  const clear = async () => { await press(tab("Query")); await press(button(panel("Query"), "Clear")); };
  const card = async (nth: number) => { await history(); await press(find("[data-history-card]")[nth]); };
  const openTrips = async () => { await press(tab("Sources")); await press(find('[id="sql-pane-tab-tables"]')[0]); await press(find('[data-name="trips"]')[0]); await press(button(panel("Results"), "Open as SQL")); };
  const snippet = () => act(async () => { snippets.pick("SELECT 9"); });

  it.each<[string, string, () => Promise<unknown>]>([
    ["Clear", "Query", () => press(button(panel("Query"), "Clear"))],
    ["a query of the history", "Query", async () => { await history(); await press(find("[data-history-card]")[0]); }],
    ["Run again", "Results", async () => { await history(); await press(button(panel("Sources"), "Run again")); }],
    ["Open as SQL", "Results", openTrips],
  ])("can be had back after %s", async (_, part, go) => {
    keepRun();
    await open();
    await type(TYPED);
    await go();
    expect(editor.now.value).not.toBe(TYPED);
    expect(shown()).toEqual([part]);
    expect(told()).toMatch(/^Your query was (replaced|cleared)\. Undo$/);
    await undo();
    expect([shown(), editor.now.value, told()]).toEqual([["Query"], TYPED, ""]);
  });

  it.each<[string, (() => Promise<unknown>)[], string, string]>([
    ["two old queries", [() => card(0), () => card(1)], "SELECT 8", "replaced"],
    ["the same old query twice", [() => card(0), () => card(0)], "SELECT 7", "replaced"],
    ["an old query and Open as SQL", [() => card(0), openTrips], "trips", "replaced"],
    ["Clear and an old query", [clear, () => card(0)], "SELECT 7", "replaced"],
    ["an old query and Clear", [() => card(0), clear], "", "cleared"],
    ["Clear and a snippet", [clear, snippet], "SELECT 9", "replaced"],
  ])("is the typed one still, after %s", async (_, steps, holds, words) => {
    keepRun({ ...RAN, id: "b", sql: "SELECT 8" });
    await open();
    await type(TYPED);
    for (const step of steps) await step();
    expect(editor.now.value).toContain(holds);
    expect(told()).toBe(`Your query was ${words}. Undo`);
    await undo();
    expect([shown(), editor.now.value, told()]).toEqual([["Query"], TYPED, ""]);
    // What is back is somebody's own again, and can be lost again.
    await card(0);
    expect(told()).toBe("Your query was replaced. Undo");
  });

  it("is not told of any more once the page puts the same text back", async () => {
    keepRun({ ...RAN, id: "b", sql: TYPED });
    await open();
    await type(TYPED);
    await card(0);
    expect(told()).toBe("Your query was replaced. Undo");
    await card(1);
    expect([editor.now.value, told()]).toEqual([TYPED, ""]);
  });

  it("is told of until the next edit, and only where it was edited", async () => {
    keepRun();
    await open();
    await history();
    await press(find("[data-history-card]")[0]);
    expect([editor.now.value, told()]).toEqual(["SELECT 7", ""]);
    // What the page wrote and nobody touched is no loss.
    await press(button(panel("Query"), "Clear"));
    expect([editor.now.value, told()]).toEqual(["", ""]);
    await type(TYPED);
    await press(button(panel("Query"), "Clear"));
    expect(told()).toBe("Your query was cleared. Undo");
    await type("S");
    expect(told()).toBe("");
  });

  it("can still be had back as the phone loads the page again, until the next edit", async () => {
    keepRun();
    await open();
    await type(TYPED);
    await card(0);
    for (let times = 0; times < 2; times++) { close(); await open(); }
    expect([shown(), editor.now.value, told()]).toEqual([["Query"], "SELECT 7", "Your query was replaced. Undo"]);
    await undo();
    expect([editor.now.value, told()]).toEqual([TYPED, ""]);
    await card(0);
    await type("SELECT 77");
    close();
    await open();
    expect([editor.now.value, told()]).toEqual(["SELECT 77", ""]);
    // And one that was cleared: then there is no draft to restore.
    await press(button(panel("Query"), "Clear"));
    close();
    await open();
    expect([editor.now.value, told()]).toEqual(["", "Your query was cleared. Undo"]);
    await undo();
    expect(editor.now.value).toBe("SELECT 77");
  });

  it("is told of on a phone alone, where no key brings it back", async () => {
    size(1280, 720);
    await open();
    await type(TYPED);
    await press(find("button").find((b) => nameOf(b) === "Clear"));
    expect(find("[data-replaced]").map((line) => line.textContent).join("")).toBe("");
  });

  it("is not replaced as a wide window loads a page again that opened with a table", async () => {
    size(1280, 720);
    atTable("trips");
    await open();
    await opened();
    const starter = editor.now.value;
    expect([starter.includes("trips"), signals.length]).toEqual([true, 1]);
    await type(TYPED);
    close();
    await open();
    await opened();
    expect([editor.now.value, signals.length]).toEqual([TYPED, 1]);
    // An untouched one opens as it did, with its rows.
    await type(starter);
    close();
    await open();
    await opened();
    expect([editor.now.value, signals.length]).toEqual([starter, 2]);
    // Another way to the page with a table is a new entry, and asks for it.
    await type(TYPED);
    close();
    entry = { state: { __NA: true } };
    await open();
    await opened();
    expect([editor.now.value, signals.length]).toEqual([starter, 3]);
  });

  it("is not replaced as the phone loads a page again that opened with a table", async () => {
    atTable("trips");
    await open();
    await opened();
    const starter = editor.now.value;
    expect([starter.includes("trips"), signals.length]).toEqual([true, 1]);
    await answer!(3);
    await press(tab("Query"));
    await type(TYPED);
    close();
    await open();
    await opened();
    expect([editor.now.value, shown(), signals.length]).toEqual([TYPED, ["Query"], 1]);
    // An untouched one opens as it did, with its rows.
    await type(starter);
    close();
    await open();
    await opened();
    expect([editor.now.value, shown(), signals.length]).toEqual([starter, ["Results"], 2]);
  });

  it("comes back where the page opens with a table over it", async () => {
    kept.set(SQL_KEYS.draft, JSON.stringify({ text: TYPED, seed: null }));
    atTable("trips");
    await open();
    await opened();
    expect([shown(), told()]).toEqual([["Results"], "Your query was replaced. Undo"]);
    await undo();
    expect([shown(), editor.now.value]).toEqual([["Query"], TYPED]);
  });
});
