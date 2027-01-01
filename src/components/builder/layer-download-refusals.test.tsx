import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ERROR_CATALOGUE } from "@/lib/api/error-catalogue";
import type { Layer } from "@/lib/metadata/maps";
import { aLayer } from "../testing/a-map";
import { mountForm } from "../testing/field-host";
import { DownloadNotes } from "./DownloadNotes";
import { LayerDownloadControlProvider } from "./LayerDownloadControlProvider";
import { useLayerDataDownloads } from "./use-layer-data-downloads";

/** Why a layer's data cannot be downloaded, as the note says it. */
let page: ReturnType<typeof mountForm>;
let answer: { code: string; message: string; status: number };
beforeEach(() => {
  page = mountForm();
  vi.stubGlobal("fetch", vi.fn(async () => Response.json({ error: { code: answer.code, message: answer.message } }, { status: answer.status })));
});
afterEach(() => { page.unmount(); vi.unstubAllGlobals(); });

const RACKS = aLayer({ id: "racks", name: "Racks", viz: { type: "arc" } as Layer["viz"] });
function Downloads({ layers }: { layers: Layer[] }) {
  const { port, activeDownloads, failures } = useLayerDataDownloads("m", layers);
  return <><button onClick={() => void port.start("racks", "csv")}>CSV</button><DownloadNotes activeDownloads={activeDownloads} downloadFailures={failures} /></>;
}
const now = (layers: Layer[]) => page.render(<LayerDownloadControlProvider preparationTimeoutMs={5000}><Downloads layers={layers} /></LayerDownloadControlProvider>);
async function refused(code: string, message: string, status: number) {
  answer = { code, message, status };
  await now([RACKS]);
  await page.press(page.button("CSV"));
  await page.settle();
  const note = page.one('[data-layer-download-failed="racks:csv"]');
  return { says: note.querySelector("p")!.textContent, offers: note.querySelectorAll("button").map((each) => each.textContent || each.getAttribute("aria-label")) };
}

describe("a download that is refused", () => {
  it.each([
    "Choose the origin and destination fields for this visualization.",
    "GeoJSON needs a geometry column, and this result has none. Download CSV or Parquet instead.",
  ])("says what the layer lacks, and offers no second try that ends the same: %s", async (message) => {
    expect(await refused("invalid_request", message, 400)).toEqual({ says: message, offers: ["Dismiss"] });
  });

  it("keeps the engine's words out of the note, and offers another try", async () => {
    expect(await refused("sql_error", "Binder Error: secret_column", 400)).toEqual({ says: ERROR_CATALOGUE.sql_error, offers: ["Retry", "Dismiss"] });
  });

  const notes = () => page.all("[data-layer-download-failed]").length;
  const LACKS = ["invalid_request", "Choose the origin and destination fields for this visualization.", 400] as const;

  it.each<[string, Layer[]]>([
    ["its fields are chosen", [{ ...RACKS, viz: { type: "arc", sourceLng: "a", sourceLat: "b" } as unknown as Layer["viz"] }]],
    ["its query is another", [{ ...RACKS, sql: "SELECT 1" }]],
    ["it is filtered", [{ ...RACKS, filters: [{ kind: "values", field: "kind", values: ["a"] }] as unknown as Layer["filters"] }]],
    ["it is deleted", []],
  ])("goes once %s, and does not come back", async (_, layers) => {
    await refused(...LACKS);
    await now(layers);
    expect(notes()).toBe(0);
    await now([RACKS]);
    expect(notes()).toBe(0);
  });

  it("goes with a change of the query where the engine refused it, too", async () => {
    await refused("sql_error", "Binder Error: secret_column", 400);
    await now([{ ...RACKS, sql: "SELECT 1" }]);
    expect(notes()).toBe(0);
  });

  it("stays while only another layer changes, or how this one looks and is called", async () => {
    await refused(...LACKS);
    await now([aLayer({ id: "piers", name: "Piers" }), { ...RACKS, name: "Bike racks", visible: false, style: { ...RACKS.style, opacity: 0.5 } }]);
    expect(notes()).toBe(1);
  });

  it("stays where no answer came: that says nothing of the layer", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => { throw new TypeError("Failed to fetch"); }));
    await now([RACKS]);
    await page.press(page.button("CSV"));
    await page.settle();
    await now([{ ...RACKS, sql: "SELECT 1" }]);
    expect(notes()).toBe(1);
  });
});
