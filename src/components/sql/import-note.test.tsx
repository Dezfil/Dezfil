import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { installDomHost } from "../testing/dom-host";
import { SqlConsole } from "./SqlConsole";

/**
 * What the SQL page says under Add data: a dataset that is ready for a
 * moment, and what an import left out until the person dismisses it. The
 * dialog is a stand-in that hands the page an import's answer.
 */

const dialog = vi.hoisted(() => ({ props: null as null | { onSkipped: (skipped: unknown[]) => void; onTableCreated: (table: unknown) => void } }));
vi.mock("next/dynamic", () => ({ default: () => () => null }));
vi.mock("./use-table-listing", () => ({ useTableListing: () => ({ state: { status: "pending" }, refresh: () => {}, retry: () => {} }) }));
vi.mock("./use-schema-inventory", () => ({
  useSchemaInventory: () => ({ completion: { tables: {} }, get: () => undefined, columnsOf: () => [], progress: null, invalidate: () => {} }),
}));
vi.mock("./SqlAssistantHost", () => ({ useSqlAssistant: () => ({ docked: false, offset: 0 }), SqlAssistantHost: () => null }));
vi.mock("./use-console-splits", () => ({ useConsoleSplits: () => ({ paneWidth: 342, editorHeight: 260, hydrate: () => {}, startDrag: () => {} }) }));
vi.mock("../shell/use-header-reach", () => ({ useHeaderReach: () => {} }));
vi.mock("../use-upload-queue", () => ({ useUploadQueue: () => ({ dismiss: () => {} }) }));
vi.mock("../AddDataDialog", () => ({ AddDataDialog: (props: NonNullable<typeof dialog.props>) => { dialog.props = props; return null; } }));
vi.mock("../AddToMapDialog", () => ({ AddToMapDialog: () => null }));
vi.mock("./ResultsPane", () => ({ ResultsPane: () => null }));
vi.mock("./SnippetsMenu", () => ({ SnippetsMenu: () => null }));
vi.mock("./HistoryList", () => ({ HistoryList: () => null }));
vi.mock("./ConsoleTableBrowser", () => ({ ConsoleTableBrowser: () => null }));

let host: ReturnType<typeof installDomHost>;
let root: ReturnType<typeof createRoot>;
beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  host = installDomHost();
  vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => {}, removeItem: () => {} });
  root = createRoot(host.document.body as unknown as Element);
  await act(async () => root.render(<SqlConsole />));
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.uninstall();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

/** The note's look: the page's quiet line, or the failure note in its tone.
 * The page's other live region is empty here. */
const shown = () => [
  ...host.document.body.querySelectorAll('[role="status"]').filter((n) => n.textContent !== "").map((n) => ["success", n.textContent]),
  ...host.document.body.querySelectorAll('[role="alert"]').map((n) => [n.getAttribute("data-tone"), n.querySelector("p")?.textContent]),
];
const minute = () => act(async () => { vi.advanceTimersByTime(60_000); });
/** An import from a link: what it left out, then each table it made. */
const answer = (skipped: unknown[], ...tables: string[]) => act(async () => {
  dialog.props!.onSkipped(skipped);
  for (const name of tables) dialog.props!.onTableCreated({ name });
});

it("says for a moment that a dataset is ready", async () => {
  await answer([], "roads");
  expect(shown()).toEqual([["success", "roads is ready."]]);
  await minute();
  expect(shown()).toEqual([]);
});

it("keeps what an import left out until it is dismissed, past the datasets it made", async () => {
  await answer([{ layer: "roads.shp", reason: "2 rows have no shape", imported: true }], "roads", "rivers");
  const said = [["warn", "Imported with something missing: roads.shp (2 rows have no shape)"]];
  expect(shown()).toEqual(said);
  await minute();
  expect(shown()).toEqual(said);
  await act(async () => host.document.body.querySelector('[role="alert"]')!.querySelectorAll("button").find((b) => b.getAttribute("aria-label") === "Dismiss")!.click());
  expect(shown()).toEqual([]);
  // The next import is said again, also from a source that leaves nothing out.
  await act(async () => host.document.body.querySelectorAll("button").find((b) => b.textContent?.includes("Add data"))!.click());
  await act(async () => dialog.props!.onTableCreated({ name: "lakes" }));
  expect(shown()).toEqual([["success", "lakes is ready."]]);
});
