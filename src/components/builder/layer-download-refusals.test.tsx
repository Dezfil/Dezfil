import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ERROR_CATALOGUE } from "@/lib/api/error-catalogue";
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

const LAYERS = [{ id: "racks", name: "Racks" }];
function Downloads() {
  const { port, activeDownloads, failures } = useLayerDataDownloads("m", LAYERS);
  return <><button onClick={() => void port.start("racks", "csv")}>CSV</button><DownloadNotes activeDownloads={activeDownloads} downloadFailures={failures} /></>;
}
async function refused(code: string, message: string, status: number) {
  answer = { code, message, status };
  await page.render(<LayerDownloadControlProvider preparationTimeoutMs={5000}><Downloads /></LayerDownloadControlProvider>);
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
});
