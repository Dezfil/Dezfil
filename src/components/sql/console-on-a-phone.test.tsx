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
  now: null as unknown as { value: string; wrap?: boolean; onChange: (text: string) => void; onRun: (sql: string, meta?: { selection: boolean; from: number }) => void },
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
vi.mock("./SqlAssistantHost", () => ({ useSqlAssistant: () => ({ docked: false, offset: 0 }), SqlAssistantHost: () => <aside aria-label="Assistant" /> }));
vi.mock("./use-console-splits", () => ({ useConsoleSplits: () => ({ paneWidth: 342, editorHeight: 260, hydrate: () => {}, startDrag: () => {} }) }));
vi.mock("../shell/use-header-reach", () => ({ useHeaderReach: () => {} }));
vi.mock("../use-upload-queue", () => ({ useUploadQueue: () => ({ dismiss: () => {} }) }));
vi.mock("../AddDataDialog", () => ({ AddDataDialog: () => null }));
vi.mock("../AddToMapDialog", () => ({ AddToMapDialog: () => null }));
vi.mock("next/link", () => ({ default: (props: React.ComponentProps<"a">) => <a {...props} /> }));
vi.mock("./use-anchored", () => ({ useAnchored: () => ({ top: 0, left: 0 }) }));
vi.mock("./ResultMap", () => ({ ResultMap: () => null }));
vi.mock("./SnippetsMenu", () => ({ SnippetsMenu: () => null }));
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
const panel = (name: string) => find(`[data-part="${name}"]`)[0];
const shown = () => find("[data-part]").filter((part) => part.hasAttribute("data-open")).map((part) => part.getAttribute("data-part"));
const press = (el: HostElement | undefined) => act(async () => { el!.click(); });
const button = (within: HostElement, name: string) => within.querySelectorAll("button").find((b) => (b.getAttribute("aria-label") ?? b.textContent).trim().startsWith(name));
const rows = () => panel("results").querySelectorAll("tbody")[0]?.querySelectorAll("tr") ?? [];
const type = (text: string) => act(async () => { editor.now.onChange(text); });
const toSources = () => act(async () => { host.window.dispatchEvent({ type: "keydown", metaKey: true, key: "k", preventDefault: () => {} } as never); });

describe("the SQL page on a phone", () => {
  it("opens Results for every way to run", async () => {
    await open();
    expect(shown()).toEqual(["query"]);
    await type("SELECT 1");
    const ways: [string, () => Promise<unknown>][] = [
      ["the keys in the editor", () => act(async () => { editor.now.onRun("SELECT 1"); })],
      ["Run query", () => press(button(panel("query"), "Run query"))],
      ["Open as SQL", async () => { await press(find('[data-name="trips"]')[0]); await press(button(panel("results"), "Open as SQL")); }],
      ["Run again", async () => { await press(find('[id="sql-pane-tab-history"]')[0]); await press(button(panel("sources"), "Run again")); }],
    ];
    for (const [way, go] of ways) {
      await toSources();
      expect(shown(), way).toEqual(["sources"]);
      await go();
      expect(shown(), way).toEqual(["results"]);
      await answer!(3);
      expect(rows(), way).toHaveLength(3);
    }
    expect(signals).toHaveLength(ways.length);
  });

  it("keeps the text, the running query and its result under every part, and as the phone is turned", async () => {
    await open();
    await type("SELECT n FROM trips");
    await press(button(panel("query"), "Run query"));
    await toSources();
    await resized(844, 390);
    expect(shown()).toEqual(["sources"]);
    await resized(1280, 720);
    expect(shown()).toEqual([]);
    expect(host.document.body.hasAttribute("data-phone-page")).toBe(false);
    await resized(390, 844);
    expect(host.document.body.getAttribute("data-phone-page")).toBe("whole");
    // Turning it and looking elsewhere stopped nothing.
    expect(signals[0].aborted).toBe(false);
    await answer!(2);
    expect(shown()).toEqual(["sources"]);
    expect(rows()).toHaveLength(2);
    expect(editor.now.value).toBe("SELECT n FROM trips");
    expect(editor.mounted).toBe(1);
  });

  it("wraps the lines, and as the instance says in a wide window", async () => {
    await open();
    expect(editor.now.wrap).toBe(true);
    await resized(1280, 720);
    expect(editor.now.wrap).toBe(false);
  });

  it("opens an old query in Query", async () => {
    kept.set(SQL_KEYS.history, JSON.stringify([{ id: "a", sql: "SELECT 7", at: new Date().toISOString(), ok: true, rows: 1, ms: 1, code: null, tables: [] }]));
    await open();
    await toSources();
    await press(find('[id="sql-pane-tab-history"]')[0]);
    await press(find("[data-history-card]")[0]);
    expect([shown(), editor.now.value]).toEqual([["query"], "SELECT 7"]);
    expect(signals).toEqual([]);
  });

  it("has the same part again after Back, but no empty Results", async () => {
    await open();
    await toSources();
    close();
    await open();
    expect(shown()).toEqual(["sources"]);
    // What the router keeps of the entry stays with it.
    expect(entry.state).toMatchObject({ __NA: true });
    await press(find('[data-name="trips"]')[0]);
    expect(shown()).toEqual(["results"]);
    close();
    await open();
    expect(shown()).toEqual(["query"]);
  });
});
