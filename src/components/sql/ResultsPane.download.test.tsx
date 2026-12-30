import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { HostElement, installDomHost } from "../testing/dom-host";
import { ResultsPane } from "./ResultsPane";

/** A download belongs to the result it was asked of: the next result's button is free, and hears nothing of how the last one ended. */

vi.mock("../map/FeaturePreviewMap", () => ({ FeaturePreviewMap: () => null }));
vi.mock("./ResultMap", () => ({ ResultMap: () => null }));
vi.mock("../SaveResultAsDataset", () => ({ SaveResultAsDataset: () => null }));

let host: ReturnType<typeof installDomHost>;
let root: ReturnType<typeof createRoot>;
/** Every download asked for, to be ended by the test. */
let asked: { done: () => void; fail: (words: string) => void }[];
const proto = HostElement.prototype as unknown as { getBoundingClientRect?: () => object };
const nothing = () => {};

beforeEach(() => {
  host = installDomHost();
  Object.assign(host.window, { innerWidth: 1440, innerHeight: 1000 });
  proto.getBoundingClientRect = () => ({ top: 200, left: 300, bottom: 224, right: 324, width: 24, height: 24 });
  asked = [];
  root = createRoot(host.document.body.appendChild(host.document.createElement("div")) as unknown as Element);
});
afterEach(() => {
  act(() => root.unmount());
  delete proto.getBoundingClientRect;
  host.uninstall();
});

const show = (runId: number) => act(() => root.render(
  <ResultsPane running={null} tab="table" onTab={nothing} draft="SELECT 1" onOpenAsSql={nothing} onRetrySchema={nothing}
    onBackToResult={nothing} onDismissError={nothing} onAddToMap={nothing} proposeName={() => "query_result"} onSaved={nothing}
    onDownload={() => new Promise<void>((done, fail) => { asked.push({ done, fail: (words) => fail(new Error(words)) }); })}
    shown={{ kind: "result", run: { sql: "SELECT 1", runId, rowCount: 0, preview: [], previewTruncated: false, runtimeMs: 3, columns: [{ name: "geom", type: "GEOMETRY" }] } }} />,
));
const button = () => host.document.querySelector('[aria-haspopup="menu"]')!;
const says = () => [button().textContent.trim(), button().getAttribute("aria-busy")];
const alerts = () => host.document.querySelectorAll('[role="alert"]').map((note) => note.textContent);
function download() {
  act(() => button().click());
  act(() => host.document.querySelector('[role="menuitem"]')!.click());
}
const end = (run: () => void) => act(async () => { run(); });

it("leaves the next result's button free, and its bar without the last one's error", async () => {
  show(1);
  download();
  expect(says()).toEqual(["Preparing…", "true"]);
  show(2);
  expect(says()).toEqual(["Download", null]);
  await end(() => asked[0].fail("The first result could not be written."));
  expect([says(), alerts()]).toEqual([["Download", null], []]);
});

it("does not free the next result's own download when the last one ends", async () => {
  show(1);
  download();
  show(2);
  download();
  await end(() => asked[0].done());
  expect(says()).toEqual(["Preparing…", "true"]);
  await end(() => asked[1].fail("The disk is full."));
  expect([says(), alerts()]).toEqual([["Download", null], ["The disk is full."]]);
});
