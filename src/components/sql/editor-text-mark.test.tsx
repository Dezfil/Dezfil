import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { installDomHost } from "../testing/dom-host";
import type { SqlPageFacts } from "./assistant-context";
import { SqlConsole } from "./SqlConsole";

/**
 * The page marks the text in the editor for the assistant: it is one thing
 * while it is edited, and another one put in its place gets another mark, so
 * that a question asked about the first is never asked again about the second.
 */

const page = vi.hoisted(() => ({ host: null as unknown, editor: null as unknown, snippets: null as unknown, history: null as unknown }));
type Handle = { replaceAll(text: string): void; replaceAllSelecting(text: string): void };
vi.mock("next/dynamic", async () => {
  const { useEffect } = await import("react");
  return { default: () => function Editor(props: { handleRef: { current: Handle | null }; onReady: () => void; onChange: (text: string) => void }) {
    page.editor = props;
    const { handleRef, onReady, onChange } = props;
    useEffect(() => { handleRef.current = { replaceAll: onChange, replaceAllSelecting: onChange }; onReady(); }, [handleRef, onReady, onChange]);
    return null;
  } };
});
vi.mock("./use-table-listing", () => ({ useTableListing: () => ({ state: { status: "pending" }, refresh: () => {}, retry: () => {} }) }));
vi.mock("./use-schema-inventory", () => ({ useSchemaInventory: () => ({ completion: { tables: {} }, get: () => undefined, columnsOf: () => [], progress: null, invalidate: () => {} }) }));
vi.mock("./SqlAssistantHost", () => ({ useSqlAssistant: () => ({ docked: false, offset: 0 }), SqlAssistantHost: (props: unknown) => { page.host = props; return null; } }));
vi.mock("./use-console-splits", () => ({ useConsoleSplits: () => ({ paneWidth: 342, editorHeight: 260, hydrate: () => {}, startDrag: () => {} }) }));
vi.mock("../shell/use-header-reach", () => ({ useHeaderReach: () => {} }));
vi.mock("../use-upload-queue", () => ({ useUploadQueue: () => ({ dismiss: () => {} }) }));
vi.mock("../AddDataDialog", () => ({ AddDataDialog: () => null }));
vi.mock("../AddToMapDialog", () => ({ AddToMapDialog: () => null }));
vi.mock("./ResultsPane", () => ({ ResultsPane: () => null }));
vi.mock("./SnippetsMenu", () => ({ SnippetsMenu: (props: unknown) => { page.snippets = props; return null; } }));
vi.mock("./HistoryList", () => ({ HistoryList: (props: unknown) => { page.history = props; return null; } }));
vi.mock("./ConsoleTableBrowser", () => ({ ConsoleTableBrowser: () => null }));

let host: ReturnType<typeof installDomHost>, root: ReturnType<typeof createRoot>;
const facts = () => (page.host as { facts: SqlPageFacts }).facts;
const type = (text: string) => act(async () => { (page.editor as { onChange: (text: string) => void }).onChange(text); });
const insert = (sql: string, origin: string) => act(async () => { (page.host as { onInsert: (sql: string, origin: string) => void }).onInsert(sql, origin); });
const snippet = (sql: string) => act(async () => { (page.snippets as { onPick: (sql: string) => void }).onPick(sql); });
const click = (name: string) => act(async () => { host.document.body.querySelectorAll("button").find((button) => button.textContent?.includes(name))!.click(); });

beforeEach(async () => {
  host = installDomHost();
  const kept = new Map<string, string>();
  vi.stubGlobal("localStorage", { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => void kept.set(key, value), removeItem: (key: string) => void kept.delete(key) });
  root = createRoot(host.document.body as unknown as Element);
  await act(async () => { root.render(<SqlConsole />); });
  await type("SELECT 1");
});
afterEach(() => { act(() => root.unmount()); host.uninstall(); vi.unstubAllGlobals(); });

it.each<[string, () => Promise<unknown>, string]>([
  ["typing in it", () => type("SELECT 12"), "SELECT 12"],
  ["a proposal put below it", () => insert("SELECT 3", "SELECT 0"), "SELECT 1\n\nSELECT 3"],
  ["a snippet put below it", () => snippet("SELECT 3"), "SELECT 1\n\nSELECT 3"],
])("is the same text after %s", async (_what, change, draft) => {
  const before = facts().text;
  await change();
  expect(facts().draft).toBe(draft);
  expect(facts().text).toBe(before);
});

it.each<[string, () => Promise<unknown>, string]>([
  ["a proposal that takes its place", () => insert("SELECT 3", "SELECT 1"), "SELECT 3"],
  ["one from the history", async () => { await click("History"); await act(async () => { (page.history as { onLoad: (sql: string) => void }).onLoad("SELECT 3"); }); }, "SELECT 3"],
  ["Clear", () => click("Clear"), ""],
])("is another text after %s", async (_what, change, draft) => {
  const before = facts().text;
  await change();
  expect(facts().draft).toBe(draft);
  expect(facts().text).not.toBe(before);
});

it("is another text when a snippet fills the empty editor", async () => {
  await type("");
  const before = facts().text;
  await snippet("SELECT 3");
  expect(facts().text).not.toBe(before);
});
