import { history, undo } from "@codemirror/commands";
import { EditorState, type TransactionSpec } from "@codemirror/state";
import { act, useEffect, type RefObject } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { insertAtCursorSpec, replaceAllMarkingSpec, replaceAllSelectingSpec, replaceAllSpec, type SqlEditorHandle } from "../sql-editor-handle";
import type { SqlPosition } from "../sql-editor-extensions";
import { mountForm } from "../testing/field-host";
import { FailureNote } from "./FailureNote";
import type { Shown } from "./ResultsPane";
import { SqlConsole } from "./SqlConsole";
import { SNIPPETS, renderSnippet, type SnippetContext } from "./sql-snippets";
import { SQL_KEYS, writeStored } from "./sql-storage";

/**
 * What a snippet does to the query that is in the editor, what Run sends
 * after it, and the way back from Clear history. The editor is its own state
 * without a page: the writes, the selection and the undo are the real ones.
 */
interface EditorProps {
  value: string;
  handleRef: RefObject<SqlEditorHandle | null>;
  onReady: () => void;
  onChange: (text: string) => void;
  onSelectionChange: (selected: string) => void;
  errorAt: SqlPosition | null;
}
const editor = vi.hoisted(() => ({ late: false, mount: () => {}, state: null as unknown, props: null as unknown, dispatch: (() => {}) as (spec: object) => void, take: (() => {}) as (tr: object) => void }));
vi.mock("next/dynamic", () => ({
  default: () => function Editor(props: EditorProps) {
    useEffect(() => { editor.props = props; });
    useEffect(() => {
      let state = EditorState.create({ doc: props.value, extensions: [history()] });
      const now = () => editor.props as EditorProps;
      const take = (tr: ReturnType<EditorState["update"]>) => {
        editor.state = state = tr.state;
        if (tr.docChanged) now().onChange(state.doc.toString());
        const { from, to } = state.selection.main;
        now().onSelectionChange(state.sliceDoc(from, to));
      };
      const dispatch = (spec: TransactionSpec) => take(state.update(spec));
      const mount = () => {
        editor.state = state;
        editor.dispatch = dispatch as (spec: object) => void;
        editor.take = take as (tr: object) => void;
        now().handleRef.current = {
          replaceAll: (text) => dispatch(replaceAllSpec(state, text)),
          insertAtCursor: (text) => dispatch(insertAtCursorSpec(state, text)),
          getSelection: () => state.sliceDoc(state.selection.main.from, state.selection.main.to),
          getSelectionRange: () => (state.selection.main.empty ? null : { from: state.selection.main.from, to: state.selection.main.to }),
          replaceAllSelecting: (text, from, to) => dispatch(replaceAllSelectingSpec(state, text, from, to)),
          replaceAllMarking: (text, changed, select) => dispatch(replaceAllMarkingSpec(state, text, changed, select)),
        };
        now().onReady();
      };
      if (editor.late) editor.mount = mount; else mount();
      return () => { now().handleRef.current = null; };
    // The editor makes its state once, from the text it opens with.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);
    return null;
  },
}));
vi.mock("./use-table-listing", () => ({ useTableListing: () => ({ state: { status: "pending" }, refresh: () => {}, retry: () => {} }) }));
vi.mock("./use-schema-inventory", () => ({
  useSchemaInventory: () => ({ completion: { tables: {} }, get: () => undefined, columnsOf: () => [], progress: null, invalidate: () => {} }),
}));
vi.mock("./SqlAssistantHost", () => ({ useSqlAssistant: () => ({ docked: false, offset: 0 }), SqlAssistantHost: () => null }));
vi.mock("./use-console-splits", () => ({ useConsoleSplits: () => ({ paneWidth: 342, editorHeight: 260, hydrate: () => {}, startDrag: () => {} }) }));
vi.mock("../shell/use-header-reach", () => ({ useHeaderReach: () => {} }));
vi.mock("../use-upload-queue", () => ({ useUploadQueue: () => ({ dismiss: () => {} }) }));
vi.mock("../AddDataDialog", () => ({ AddDataDialog: () => null }));
vi.mock("../AddToMapDialog", () => ({ AddToMapDialog: () => null }));
vi.mock("./ConsoleTableBrowser", () => ({ ConsoleTableBrowser: () => null }));
vi.mock("./ResultsPane", () => ({
  ResultsPane: ({ shown }: { shown: Shown }) => (shown.kind === "error" ? <FailureNote failure={shown.failure} onDismiss={() => {}} /> : <p data-shown={shown.kind} />),
}));
/** The table that a snippet is filled in with; none is picked in Sources. */
const picked = vi.hoisted(() => ({ now: { table: "stops", geometryColumn: "geom" } as { table: string | null; geometryColumn: string | null } }));
vi.mock("./SnippetsMenu", () => ({
  SnippetsMenu: ({ onPick }: { context: SnippetContext; onPick: (sql: string) => void }) => SNIPPETS.map((snippet) => (
    <button key={snippet.id} onClick={() => onPick(renderSnippet(snippet, picked.now))}>{snippet.name}</button>
  )),
}));

const CENTROIDS = "SELECT * EXCLUDE (geom), ST_Centroid(geom) AS geom\nFROM stops;";
const BUFFER = "-- 0.002 degrees is about 200 m at Berlin's latitude\nSELECT * EXCLUDE (geom), ST_Buffer(geom, 0.002) AS geom\nFROM stops;";
let form: ReturnType<typeof mountForm>, sent: string[], kept: Map<string, string>;
const state = () => editor.state as EditorState;
const doc = () => state().doc.toString();
const selected = () => state().sliceDoc(state().selection.main.from, state().selection.main.to);
const step = async (work: () => void) => { await act(async () => work()); await form.settle(); };
const type = (text: string) => step(() => editor.dispatch(replaceAllSpec(state(), text)));
const back = () => step(() => { undo({ state: state(), dispatch: (tr) => editor.take(tr) }); });
const press = async (text: string) => { await form.press(form.button(text)); await form.settle(); };
const runs = () => form.all("button").find((b) => /^Run (query|selection)/.test(b.textContent))!;
const run = async () => { await form.press(runs()); await form.settle(); };
const says = () => form.all('[role="status"]').map((it) => it.textContent).join(" ").trim();

beforeEach(async () => {
  editor.late = false; sent = []; picked.now = { table: "stops", geometryColumn: "geom" }; kept = new Map();
  vi.stubGlobal("localStorage", { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v), removeItem: (k: string) => void kept.delete(k) });
  vi.stubGlobal("fetch", vi.fn(async (_url: string, init: RequestInit) => {
    sent.push((JSON.parse(String(init.body)) as { sql: string }).sql);
    return Response.json({ columns: [{ name: "n", type: "INTEGER" }], preview: [{ n: 1 }], rowCount: 1, previewTruncated: false, runtimeMs: 2 });
  }));
  form = mountForm();
});
afterEach(() => { form.unmount(); vi.unstubAllGlobals(); });

describe("a snippet", () => {
  it("takes the place of nothing, and of a snippet that nobody touched", async () => {
    await form.render(<SqlConsole />); await form.settle();
    await press("Buffer");
    expect([doc(), selected()]).toEqual([BUFFER, ""]);
    await press("Centroids");
    expect([doc(), selected()]).toEqual([CENTROIDS, ""]);
    await run();
    expect(sent).toEqual([CENTROIDS]);
  });

  it("lands below a query of one's own and selected, and Run sends it alone and says so", async () => {
    await form.render(<SqlConsole />); await form.settle();
    await type("SELECT * FROM stops;");
    await press("Centroids");
    expect([doc(), selected()]).toEqual([`SELECT * FROM stops;\n\n${CENTROIDS}`, CENTROIDS]);
    expect(runs().textContent).toMatch(/^Run selection/);
    await run();
    expect([sent, says()]).toEqual([[CENTROIDS], "Ran the selection only."]);
    // A third one leaves both, also the snippet that nobody changed.
    await press("Buffer");
    expect([doc(), selected()]).toEqual([`SELECT * FROM stops;\n\n${CENTROIDS}\n\n${BUFFER}`, BUFFER]);
  });

  it("goes with one undo, whether it stood alone or below", async () => {
    await form.render(<SqlConsole />); await form.settle();
    await type("SELECT 1;");
    await press("Centroids");
    await back();
    expect(doc()).toBe("SELECT 1;");
    await type("");
    await press("Buffer");
    await back();
    expect(doc()).toBe("");
  });

  it("waits for an editor that is still on its way, below the query kept from the last visit", async () => {
    editor.late = true;
    writeStored(SQL_KEYS.draft, { text: "SELECT 1;", seed: null });
    await form.render(<SqlConsole />); await form.settle();
    await press("Centroids");
    await step(() => editor.mount());
    expect([doc(), selected()]).toEqual([`SELECT 1;\n\n${CENTROIDS}`, CENTROIDS]);
    await back();
    expect(doc()).toBe("SELECT 1;");
  });

  it("names what it left open before anything is sent, until it is written", async () => {
    await form.render(<SqlConsole />); await form.settle();
    await press("Count by area");
    await run();
    expect(form.one('[role="alert"]').textContent).toContain("The query still has <areas_table> and <areas_geometry>. Write the names from your data there, then run it.");
    expect([sent, (editor.props as EditorProps).errorAt]).toEqual([[], { line: 2, column: 6 }]);
    await press("History");
    expect(form.main.textContent).toContain("Nothing run yet.");
    await type(doc().replace("<areas_table>", "areas"));
    await run();
    expect(form.one('[role="alert"]').textContent).toContain("The query still has <areas_geometry>. Write the name from your data there, then run it.");
    await type(doc().replace("<areas_geometry>", "geom"));
    await run();
    expect([sent.length, form.all('[role="alert"]').length]).toEqual([1, 0]);
  });

  it("without a picked table names the table and its column too, and only where they are part of the query", async () => {
    picked.now = { table: null, geometryColumn: null };
    await form.render(<SqlConsole />); await form.settle();
    await press("Centroids");
    await run();
    expect(form.one('[role="alert"]').textContent).toContain("The query still has <geometry_column> and <your_table>.");
    await type("SELECT '<your_table>' AS name -- <your_table>\nFROM stops WHERE a<b AND b>c");
    await run();
    expect(sent).toHaveLength(1);
  });
});

describe("Clear history", () => {
  const cards = () => form.all("[data-history-card]").map((card) => card.textContent);
  const ran = async (...queries: string[]) => { for (const sql of queries) { await type(sql); await run(); } };

  it("empties the list and its store at once, and Undo puts all of it back", async () => {
    await form.render(<SqlConsole />); await form.settle();
    await ran("SELECT 1", "SELECT 2");
    await press("History");
    const before = cards();
    expect(before).toHaveLength(2);
    await press("Clear history");
    expect([cards(), says()]).toEqual([[], expect.stringContaining("Cleared 2 queries. Undo")]);
    expect([...kept.values()].join()).not.toContain("SELECT 1");
    await press("Undo");
    expect(cards()).toEqual(before);
    expect(form.main.textContent).not.toContain("Cleared");
    expect([...kept.values()].join()).toContain("SELECT 1");
  });

  it("puts it back under what ran since, each query once", async () => {
    await form.render(<SqlConsole />); await form.settle();
    await ran("SELECT 1", "SELECT 2");
    await press("History");
    await press("Clear history");
    await ran("SELECT 3", "SELECT 1");
    expect([cards().length, says()]).toEqual([2, expect.stringContaining("Cleared 2 queries. Undo")]);
    await press("Undo");
    expect(cards().map((text) => /SELECT \d/.exec(text)![0])).toEqual(["SELECT 1", "SELECT 3", "SELECT 2"]);
  });
});
