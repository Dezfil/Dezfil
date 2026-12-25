import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { installDomHost } from "../testing/dom-host";
import { SqlConsole } from "./SqlConsole";

/**
 * What the SQL page says under Add data: a dataset that is ready for a
 * moment, and what an import left out until the person dismisses it. The
 * dialog is a stand-in that hands the page an import's answer. A batch of
 * files goes on after the dialog is closed, and what became of it is said
 * here in the words of every other page that takes files.
 */

const dialog = vi.hoisted(() => ({ props: null as null | { open: boolean; onClose: () => void; onSkipped: (skipped: unknown[]) => void; onTableCreated: (table: unknown) => void } }));
const queue = vi.hoisted(() => ({ settle: null as null | ((report: unknown) => void), stopped: 0, settled: false, resets: 0 }));
vi.mock("next/dynamic", () => ({ default: () => () => null }));
vi.mock("./use-table-listing", () => ({ useTableListing: () => ({ state: { status: "pending" }, refresh: () => {}, retry: () => {} }) }));
vi.mock("./use-schema-inventory", () => ({
  useSchemaInventory: () => ({ completion: { tables: {} }, get: () => undefined, columnsOf: () => [], progress: null, invalidate: () => {} }),
}));
vi.mock("./SqlAssistantHost", () => ({ useSqlAssistant: () => ({ docked: false, offset: 0 }), SqlAssistantHost: () => null }));
vi.mock("./use-console-splits", () => ({ useConsoleSplits: () => ({ paneWidth: 342, editorHeight: 260, hydrate: () => {}, startDrag: () => {} }) }));
vi.mock("../shell/use-header-reach", () => ({ useHeaderReach: () => {} }));
vi.mock("../use-upload-queue", () => ({
  useUploadQueue: ({ onSettled }: { onSettled: (report: unknown) => void }) => {
    queue.settle = onSettled;
    return { dismiss: () => queue.stopped, reset: () => { queue.resets += 1; }, current: () => ({ settled: queue.settled }) };
  },
}));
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
  Object.assign(queue, { stopped: 0, settled: false, resets: 0 });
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

const press = (name: string) => act(async () => host.document.body.querySelectorAll("button").find((b) => b.textContent?.includes(name))!.click());
const close = () => act(async () => dialog.props!.onClose());
/** A batch of files that has come to its end. */
const settles = (over: Record<string, unknown>) => act(async () => queue.settle!({
  files: 1, imported: 0, failed: 0, unconfirmed: 0, notStarted: 0, entries: [], tables: [], skips: [], dismissed: false, batch: 1, ...over,
}));
const LANDED = { imported: 1, tables: [{ name: "wells" }], entries: [{ name: "wells.csv", state: "imported" }] };
const FAILED = { failed: 1, entries: [{ name: "roads.csv", state: "failed", error: "The file is empty." }] };

it.each([
  ["landed", LANDED, ["success", "wells is ready."]],
  ["failed", FAILED, ["danger", "roads.csv could not be imported: The file is empty"]],
])("says that an upload %s after its dialog was closed, and drops the batch", async (_how, report, said) => {
  await press("Add data");
  await close();
  expect(shown()).toEqual([]);
  await settles(report);
  expect(shown()).toEqual([said]);
  expect(queue.resets).toBe(1);
});

it("closes the dialog on a batch that landed whole, and keeps it open on any other", async () => {
  await press("Add data");
  await settles(FAILED);
  expect(dialog.props!.open).toBe(true);
  expect(shown()).toEqual([]);
  await settles(LANDED);
  expect(dialog.props!.open).toBe(false);
  expect(shown()).toEqual([["success", "wells is ready."]]);
});

it("says how many files a close kept from starting, and drops a batch that is over", async () => {
  await press("Add data");
  queue.stopped = 2;
  await close();
  expect(shown()).toEqual([["success", "Stopped. 2 queued files were not started."]]);
  expect(queue.resets).toBe(0);
  await press("Add data");
  Object.assign(queue, { stopped: 0, settled: true });
  await close();
  expect(queue.resets).toBe(1);
});
