import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { TableListing } from "../api";
import { installDomHost } from "../testing/dom-host";
import { SignedIn } from "../sharing/signed-in";
import type { TextRange } from "../sql-editor-handle";
import type { SqlPosition } from "../sql-editor-extensions";
import { SqlConsole } from "./SqlConsole";
import { SQL_KEYS } from "./sql-storage";

/**
 * What the page says and does when a query gives no result: the missing table
 * by its name with the name that was likely meant, a result that is too big
 * with a way to keep it, and the reason kept with the run in History.
 */

const page = vi.hoisted(() => ({
  editor: null as unknown as { value: string; errorAt: SqlPosition | null; onChange: (text: string) => void; onRun: (sql: string, meta?: { selection: boolean; from: number }) => void },
  marked: [] as { text: string; changed: TextRange; select: TextRange }[],
  tables: [] as TableListing[],
  refreshed: 0,
}));
vi.mock("next/dynamic", async () => {
  const { useEffect } = await import("react");
  return { default: () => function Editor(props: typeof page.editor & { handleRef: { current: unknown }; onReady: () => void }) {
    page.editor = props;
    const { handleRef, onReady, onChange } = props;
    useEffect(() => {
      handleRef.current = {
        replaceAll: onChange,
        getSelectionRange: () => null,
        replaceAllMarking: (text: string, changed: TextRange, select: TextRange) => { page.marked.push({ text, changed, select }); onChange(text); },
      };
      onReady();
      // As the real editor, which keeps its handle while the page draws again.
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [handleRef]);
    return null;
  } };
});
vi.mock("./use-table-listing", () => ({ useTableListing: () => ({ state: { status: "ready", value: page.tables }, refresh: () => { page.refreshed++; }, retry: () => {} }) }));
vi.mock("./use-schema-inventory", () => ({ useSchemaInventory: () => ({ completion: { tables: {} }, get: () => undefined, columnsOf: () => [], progress: null, invalidate: () => {} }) }));
vi.mock("./SqlAssistantHost", () => ({ useSqlAssistant: () => ({ docked: false, offset: 0 }), SqlAssistantHost: () => null }));
vi.mock("./use-console-splits", () => ({ useConsoleSplits: () => ({ paneWidth: 342, editorHeight: 260, hydrate: () => {}, startDrag: () => {} }) }));
vi.mock("../shell/use-header-reach", () => ({ useHeaderReach: () => {} }));
vi.mock("../use-upload-queue", () => ({ useUploadQueue: () => ({ dismiss: () => {} }) }));
vi.mock("../AddDataDialog", () => ({ AddDataDialog: () => null }));
vi.mock("../AddToMapDialog", () => ({ AddToMapDialog: () => null }));
vi.mock("next/link", () => ({ default: (props: React.ComponentProps<"a">) => <a {...props} /> }));
vi.mock("./use-anchored", () => ({ useAnchored: () => ({ top: 0, left: 0 }) }));
vi.mock("./ResultMap", () => ({ ResultMap: () => null }));
vi.mock("./EditorBar", () => ({ EditorBar: ({ says }: { says: string }) => <output>{says}</output> }));
vi.mock("./ConsoleTableBrowser", () => ({ ConsoleTableBrowser: () => null }));

const table = (name: string, owner: string | null = null): TableListing =>
  ({ id: `${owner}.${name}`, name, qualifiedName: owner ? `${owner}.${name}` : name, owner: { name: owner === "lena_vogel" ? "Lena Vogel" : "Jonas Weber", sqlName: owner ?? "jonas_weber" }, geometryColumn: null, geometryType: null, rowCount: 1, sizeBytes: 1 }) as unknown as TableListing;
const UNKNOWN = { code: "sql_error", message: "The query refers to an unknown table.", queryAtFault: true };

let host: ReturnType<typeof installDomHost>, root: ReturnType<typeof createRoot>, kept: Map<string, string>;
let answer: () => Response | Promise<Response>;
const refuse = (error: object) => { answer = () => Response.json({ error }, { status: 400 }); };
const give = (rows: number) => { answer = () => Response.json({ columns: [{ name: "n", type: "INTEGER" }], preview: Array.from({ length: rows }, (_, n) => ({ n })), rowCount: rows, previewTruncated: false, runtimeMs: 1 }); };
const find = (selector: string) => host.document.body.querySelectorAll(selector);
const results = () => find("section").find((s) => s.getAttribute("aria-label") === "Results")!;
const button = (name: string) => results().querySelectorAll("button").find((b) => b.textContent.trim() === name);
const press = (name: string) => act(async () => { button(name)!.click(); });
const type = (text: string) => act(async () => { page.editor.onChange(text); });
const run = (sql = page.editor.value, meta?: { selection: boolean; from: number }) => act(async () => { page.editor.onRun(sql, meta); });
const said = () => find("output")[0].textContent;
const alert = () => results().querySelectorAll('[role="alert"]').map((a) => a.querySelectorAll("p")[0]?.textContent ?? a.textContent).join("|");
const history = () => JSON.parse(kept.get(SQL_KEYS.history) ?? "[]") as { why?: string; code: string | null }[];

beforeEach(async () => {
  host = installDomHost();
  Object.assign(host.window, { innerWidth: 1440, innerHeight: 1000, location: { search: "" } });
  kept = new Map();
  vi.stubGlobal("localStorage", { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => void kept.set(key, value), removeItem: (key: string) => void kept.delete(key) });
  vi.stubGlobal("fetch", vi.fn(async () => answer()));
  Object.assign(page, { marked: [], refreshed: 0, tables: [table("trips"), table("roads", "lena_vogel")] });
  root = createRoot(host.document.body as unknown as Element);
  await act(async () => { root.render(<SignedIn account={{ name: "Jonas Weber", sqlName: "jonas_weber" }}><SqlConsole /></SignedIn>); });
});
afterEach(() => { vi.useRealTimers(); act(() => root.unmount()); host.uninstall(); vi.unstubAllGlobals(); });

describe("a table that is not there", () => {
  it("is named with the one that was likely meant, and the button writes it", async () => {
    refuse(UNKNOWN);
    await type("SELECT trps.day\nFROM trps");
    await run();
    expect(alert()).toBe("There is no table called trps in your Sources. Did you mean trips?");
    // The server's own sentence says less than the note, so it is not shown.
    expect(results().querySelector("details")).toBeNull();
    expect(page.editor.errorAt).toEqual({ line: 2, column: 6 });
    await press("Use that name");
    expect(page.editor.value).toBe("SELECT trips.day\nFROM trips");
    // Marked, and the caret behind it: a selected name would run alone.
    expect(page.marked[0].changed).toEqual({ from: 22, to: 27 });
    expect(page.marked[0].select).toEqual({ from: 27, to: 27 });
    expect(alert()).toBe("");
    expect(page.editor.errorAt).toBeNull();
    expect(said()).toBe("Name changed. Run the query again.");
    expect(fetch).toHaveBeenCalledTimes(1);
    await type("SELECT trips.day\nFROM trips LIMIT 1");
    expect(said()).toBe("");
  });

  it("is mended where a selection ran, which is selected again", async () => {
    refuse(UNKNOWN);
    await type("SELECT * FROM trps;\nSELECT * FROM trps");
    await run("\nSELECT * FROM trps", { selection: true, from: 19 });
    expect(page.editor.errorAt).toEqual({ line: 2, column: 15 });
    await press("Use that name");
    expect(page.marked[0]).toEqual({ text: "SELECT * FROM trps;\nSELECT * FROM trips", changed: { from: 34, to: 39 }, select: { from: 20, to: 39 } });
  });

  it("has no button once the query was changed, and has it again after an Undo", async () => {
    refuse(UNKNOWN);
    await type("SELECT * FROM trps");
    await run();
    for (const changed of ["SELECT 1 FROM trps", "SELECT * FROM trps2", "-- SELECT * FROM trps"]) {
      await type(changed);
      expect(button("Use that name"), changed).toBeUndefined();
    }
    expect(alert()).toContain("Did you mean trips?");
    await type("SELECT * FROM trps");
    expect(button("Use that name")).toBeDefined();
  });

  it("is somebody else's, by their name and by its name in SQL", async () => {
    refuse(UNKNOWN);
    await type("SELECT * FROM roads");
    await run();
    expect(alert()).toBe("There is no table called roads in your Sources. Lena Vogel has one: in SQL it is lena_vogel.roads.");
    await press("Use that name");
    expect(page.editor.value).toBe("SELECT * FROM lena_vogel.roads");
  });

  it("is in the list and could not be read: the list is read again", async () => {
    refuse(UNKNOWN);
    await type("SELECT * FROM trips");
    await run();
    expect(alert()).toBe("The table trips could not be read. It may be gone, no longer shared with you, or its file may be damaged.");
    expect(button("Use that name")).toBeUndefined();
    expect(page.refreshed).toBe(1);
  });

  it.each([
    [[table("roads", "ada"), table("roads", "bo")], "SELECT * FROM roads", "Several people have one. Write whose you mean, like ada.roads."],
    [[table("trips_2024"), table("trips_2025")], "SELECT * FROM trips", "Did you mean trips_2024 or trips_2025?"],
    [[table("parks")], "SELECT * FROM foo", "Check the name there."],
  ])("says what else is known, without a button", async (tables, sql, words) => {
    page.tables = tables;
    refuse(UNKNOWN);
    await type(sql);
    await run();
    expect(alert()).toContain(words);
    expect(button("Use that name")).toBeUndefined();
  });
});

describe("Technical detail", () => {
  const BUSY = "The server is busy. Try again in a moment.";
  it.each<[string, () => Response, string]>([
    ["a refusal in the app's own words", () => Response.json({ error: { code: "sql_rejected", message: "Only one SELECT can run here." } }, { status: 400 }), "Only one SELECT can run here."],
    ["an answer from in front of the app", () => new Response("<html>Come back later</html>", { status: 503 }), BUSY],
  ])("does not say the sentence again: %s", async (_, given, sentence) => {
    answer = given;
    await type("SELECT * FROM trips");
    await run();
    expect(alert()).toBe(sentence);
    expect(results().querySelector("details")).toBeNull();
    expect(host.document.body.textContent.split(sentence)).toHaveLength(2);
  });

  it("has the code and the database's own words where there are any", async () => {
    const words = 'Binder Error: Referenced column "severty" not found in FROM clause!';
    refuse({ code: "sql_error", message: words });
    await type("SELECT severty FROM trips");
    await run();
    expect(alert()).toContain("There is no column called “severty”");
    expect(results().querySelector("details")!.textContent).toContain(`sql_error: ${words}`);
  });
});

describe("the reason in History", () => {
  it.each<[object, string | undefined]>([
    [UNKNOWN, "table"],
    // Without the mark the table is there and its file could not be read.
    [{ ...UNKNOWN, queryAtFault: undefined }, undefined],
    [{ code: "sql_error", message: 'Binder Error: Referenced column "severty" not found in FROM clause!', queryAtFault: true }, "column"],
    [{ code: "query_result_too_large", message: "Too large." }, undefined],
  ])("is kept from the server's answer: %j", async (error, why) => {
    refuse(error);
    await type("SELECT * FROM trps");
    await run();
    expect(history()).toHaveLength(1);
    expect(history()[0].why).toBe(why);
  });
});

describe("a result that is too big", () => {
  const TOO_BIG = { code: "query_result_too_large", message: "The result is larger than 32 MB." };

  it("is a warning with a way to keep it, of the query that ran", async () => {
    refuse(TOO_BIG);
    await type("SELECT * FROM trips");
    await run();
    expect(results().querySelector("h2")!.textContent).toBe("Too big to show here");
    // The block says it all: what the server said would only say it again.
    expect(results().querySelector("details")).toBeNull();
    expect(button("Back to result")).toBeUndefined();
    await type("SELECT 2");
    answer = () => Response.json({ run: { id: "r", state: "succeeded", output: { id: "d", name: "trips_result" } } });
    await press("Save as table");
    await act(async () => { find("button").find((b) => b.textContent.trim() === "Save")!.click(); });
    const [path, init] = vi.mocked(fetch).mock.calls.at(-1)!;
    expect([path, JSON.parse(init!.body as string).parameters]).toEqual(["/api/operations/run", { sql: "SELECT * FROM trips", name: "trips_result" }]);
    expect(results().textContent).toContain("Saved as trips_result. open it");
    // The next proposal knows the name before the list does.
    await press("Save as table");
    expect(find("input").at(-1)!.value).toBe("trips_result_2");
  });

  it("leads back to the result before it", async () => {
    give(1);
    await type("SELECT 1 AS n");
    await run();
    expect(results().textContent).toContain("1 row1 column");
    refuse(TOO_BIG);
    await run();
    await press("Back to result");
    expect(results().querySelectorAll("table")).toHaveLength(1);
  });
});

describe("while a query runs", () => {
  const waits = () => results().querySelectorAll("p").some((p) => p.textContent === "Running your query…");
  /** The server does not answer. */
  const held = () => { answer = () => new Promise<Response>(() => {}); };
  const pass = (ms: number) => act(async () => { vi.advanceTimersByTime(ms); });
  beforeEach(() => { vi.useFakeTimers(); });

  it("the empty area says so after a moment, over what stood there", async () => {
    refuse(UNKNOWN);
    await type("SELECT * FROM trps");
    await run();
    held();
    await run();
    await pass(290);
    expect(waits()).toBe(false);
    await pass(20);
    expect(waits()).toBe(true);
    expect(results().getAttribute("data-waiting")).toBe("true");
    // Out of sight and still there, for a query that is cancelled.
    expect(alert()).toContain("Did you mean trips?");
    // The next one has a moment of its own.
    held();
    await run();
    await pass(290);
    expect(waits()).toBe(false);
  });

  it("a result stays in view", async () => {
    give(1);
    await type("SELECT 1 AS n");
    await run();
    held();
    await run();
    await pass(1000);
    expect(waits()).toBe(false);
    expect(results().getAttribute("data-busy")).toBe("true");
  });
});
