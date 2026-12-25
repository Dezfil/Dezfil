import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { DataTable } from "../api";
import { installDomHost } from "../testing/dom-host";
import type { SettleReport } from "../upload-queue";
import { useLayerSourceCoordinator } from "./use-layer-source-coordinator";

/**
 * How long the builder says how an import went: a success for four
 * seconds, and what failed or was left out until the person dismisses it.
 * The queue is a stand-in that hands the builder its settlement.
 */

const queue = vi.hoisted(() => ({ onSettled: null as null | ((report: SettleReport) => void) }));
vi.mock("../use-upload-queue", () => ({
  useUploadQueue: (options: { onSettled: (report: SettleReport) => void }) => {
    queue.onSettled = options.onSettled;
    return { current: () => ({ batch: 1, settled: true }), reset: () => {}, dismiss: () => 0 };
  },
}));

let host: ReturnType<typeof installDomHost>;
let root: ReturnType<typeof createRoot>;
let port!: ReturnType<typeof useLayerSourceCoordinator>;
beforeEach(async () => {
  vi.useFakeTimers();
  host = installDomHost();
  Object.assign(host.window, { setTimeout, clearTimeout });
  const request = vi.fn<typeof fetch>(async () => Response.json({ id: "l1", name: "roads" }));
  vi.stubGlobal("fetch", vi.fn(async () => Response.json({ error: { code: "not_found", message: "Not found." } }, { status: 404 })));
  function Probe() {
    port = useLayerSourceCoordinator({ mapId: "map", projectId: null, request, reload() {}, edited() {}, setSelectedId() {}, setFitBounds() {}, patchLayer: async () => null });
    return null;
  }
  root = createRoot(host.document.body as unknown as Element);
  await act(async () => root.render(<Probe />));
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.uninstall();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const after = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const roads = { name: "roads", geometryColumn: "geometry" } as DataTable;
const settle = (over: Partial<SettleReport>) => act(async () => queue.onSettled!({
  files: 1, imported: 0, failed: 0, unconfirmed: 0, notStarted: 0, entries: [], tables: [], skips: [], dismissed: false, batch: 1, ...over,
}));

it("says for four seconds that an import went well", async () => {
  await act(async () => port.onCatalogTableImported(roads));
  await after(100);
  expect(port.importNotice).toMatchObject({ text: "Added roads to this map", tone: "ok" });
  await after(4000);
  expect(port.importNotice).toBeNull();
});

it("keeps what an import from a link left out until it is dismissed", async () => {
  await act(async () => {
    port.setPendingSkips([{ layer: "roads.shp", reason: "2 rows have no shape", imported: true }]);
    port.onCatalogTableImported(roads);
  });
  await after(60_000);
  expect(port.importNotice).toMatchObject({ text: "Added roads to this map. Imported with something missing: roads.shp (2 rows have no shape)", tone: "warn" });
  await act(async () => port.importNotice!.onDismiss());
  expect(port.importNotice).toBeNull();
});

it("keeps what files left out, and a file that failed, until it is dismissed", async () => {
  await settle({ imported: 1, skips: [{ source: "roads.gpkg", layer: "styles", reason: "no geometry" }] });
  await after(60_000);
  expect(port.importNotice).toMatchObject({ text: "Skipped 1 member: roads.gpkg: styles (no geometry)", tone: "warn" });
  await settle({ failed: 1, entries: [{ id: 1, name: "roads.csv", state: "failed", progress: 1, error: "The file is empty." }] });
  await after(60_000);
  expect(port.importNotice).toMatchObject({ text: "roads.csv could not be imported: The file is empty", tone: "danger" });
  await act(async () => port.importNotice!.onDismiss());
  expect(port.importNotice).toBeNull();
});
