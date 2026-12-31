import { act, useState, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { MapWithLayers } from "@/lib/metadata/maps";
import { DocumentEditorContext } from "../document-editor-context";
import { DocumentSequence } from "../document-sequence";
import type { Halt } from "../document-states/halt";
import { aLayer } from "../testing/a-map";
import { HostElement, HostEvent, installDomHost } from "../testing/dom-host";
import { AddLayerTrigger } from "./add-layer/AddLayerCatalog";
import { CollapsibleSection } from "./CollapsibleSection";
import { ToolsControlPortal } from "./drawer/ToolsControl";
import { InspectorCard } from "./InspectorCard";
import { LayerList } from "./LayerList";
import { PublishPopover } from "./publish/PublishPopover";
import { NOTHING_UNSAVED, UnsavedMapProvider } from "./unsaved/marks";

/** A map that waits for a reload: whatever would change it is off and says
 * why, and what only reads goes on. Before that, everything is on. */

vi.mock("@/components/theme", () => ({ useTheme: () => ({ theme: "light" }) }));

// What a browser does and the node host leaves out: a field that is left says so.
const proto = HostElement.prototype as unknown as { blur: () => void; getBoundingClientRect?: () => object };
const leave = proto.blur;
let host: ReturnType<typeof installDomHost>, root: ReturnType<typeof createRoot>, page: HostElement, sequence: DocumentSequence;
beforeEach(() => {
  proto.blur = function (this: HostElement) { leave.call(this); this.dispatchEvent(new HostEvent("focusout", { bubbles: true })); };
  proto.getBoundingClientRect = () => ({ top: 0, left: 0, width: 0, height: 0, bottom: 0, right: 0 });
  host = installDomHost();
  Object.assign(host.window, { location: { origin: "https://maps.example.test" }, getComputedStyle: () => ({ transform: "", transformOrigin: "" }),
    Document: class {}, HTMLElement: class {}, SVGElement: class {} });
  vi.stubGlobal("IntersectionObserver", class { observe() {} disconnect() {} });
  vi.stubGlobal("fetch", vi.fn(async (input: string) => String(input) === "/api/config" ? Response.json({ rules: { "publishing.publish": "everyone", "publishing.embedding": "everyone" } })
    : String(input) === "/api/account" ? Response.json({ account: { id: "a", isAdmin: false } })
      : String(input).endsWith("/published-fields") ? Response.json({ layers: [] }) : Response.json({}, { status: 404 })));
  page = host.document.body.appendChild(host.document.createElement("div"));
  root = createRoot(page as unknown as Element);
  sequence = new DocumentSequence("m");
});
afterEach(() => { act(() => root.unmount()); host.uninstall(); vi.unstubAllGlobals(); proto.blur = leave; delete proto.getBoundingClientRect; });

const settle = () => act(async () => { for (let i = 0; i < 4; i++) await new Promise((done) => setTimeout(done, 0)); });
const show = async (node: ReactNode) => {
  await act(async () => root.render(<DocumentEditorContext.Provider value={{ sequence, request: fetch, turn: async () => {} }}>
    <UnsavedMapProvider value={{ ...NOTHING_UNSAVED, saver: { kind: "other", name: "Jonas" } }}>{node}</UnsavedMapProvider>
  </DocumentEditorContext.Provider>));
  await settle();
};
const halt = async (why?: Halt) => { await act(async () => sequence.halt(why)); await settle(); };
const WAITS = "Reload the map to change it. Jonas saved a newer version of this map.";
const all = (selector: string) => host.document.querySelectorAll(selector);
const nothing = () => {};

describe("a layer's row", () => {
  const acts = { onToggle: vi.fn(), onDelete: vi.fn(), onDuplicate: vi.fn(), onRename: vi.fn(), onEditSource: vi.fn() };
  beforeEach(() => Object.values(acts).forEach((act) => act.mockClear()));
  const list = () => show(<LayerList layers={[aLayer({ id: "roads", name: "Roads" })]} renders={{}} selectedId="roads" onSelect={nothing} onFit={nothing} onReorder={nothing}
    stylePanel={() => <input type="range" aria-label="Opacity" />} layerDataDownloads={{ start: () => true, active: () => false }} {...acts} />);
  const openMenu = async () => { await act(async () => all('button[aria-label="Layer menu"]')[0].click()); await settle(); };
  const rows = () => all('[role="menuitem"]').map((row) => [row.textContent.trim(), row.getAttribute("aria-disabled") === "true"]);
  const press = (words: string) => act(async () => all('[role="menuitem"]').find((row) => row.textContent.trim() === words)!.click());

  it("has every line on while the map takes changes", async () => {
    await list(); await openMenu();
    expect(rows()).toEqual([["Edit source", false], ["Rename", false], ["Duplicate", false], ["Export data", false], ["Delete layer", false]]);
    await press("Delete layer"); await press("Confirm delete");
    expect(acts.onDelete).toHaveBeenCalledWith("roads");
  });

  it("turns off the lines that change the map, says why once, and leaves those that read", async () => {
    await list(); await halt(); await openMenu();
    expect(rows()).toEqual([["Edit source", false], ["Rename", true], ["Duplicate", true], ["Export data", false], ["Delete layer", true]]);
    const off = all('[role="menuitem"][aria-disabled="true"]');
    for (const row of off) expect(host.document.getElementById(row.getAttribute("aria-describedby")!)!.textContent).toBe(WAITS);
    for (const words of ["Rename", "Duplicate", "Delete layer"]) await press(words);
    expect(rows()).toHaveLength(5);
    expect([acts.onDelete, acts.onDuplicate, acts.onRename].flatMap((act) => act.mock.calls)).toEqual([]);
  });

  it("closes the question about deleting where the map stops taking changes behind it", async () => {
    await list(); await openMenu(); await press("Delete layer");
    await halt();
    expect(rows().map(([words]) => words)).not.toContain("Confirm delete");
  });

  it("neither hides nor moves the layer, and holds its settings", async () => {
    await list();
    expect(all("fieldset").map((held) => held.hasAttribute("disabled"))).toEqual([false]);
    await halt();
    const eye = all("button").find((button) => button.getAttribute("aria-label")?.startsWith("Hide layer"))!;
    expect([eye.hasAttribute("disabled"), eye.getAttribute("aria-label")]).toEqual([true, `Hide layer: ${WAITS}`]);
    expect(all('button[aria-label="Reorder Roads"]')[0].hasAttribute("disabled")).toBe(true);
    expect(all("fieldset").map((held) => held.hasAttribute("disabled"))).toEqual([true]);
  });
});

it("turns off Add layer and Tools, and says why", async () => {
  host.document.body.appendChild(Object.assign(host.document.createElement("div"))).setAttribute("id", "header-actions-left");
  const open = vi.fn();
  await show(<><AddLayerTrigger onOpen={open} /><ToolsControlPortal state={{ open: false } as never} selectedLayerId={null} hidden={false} /></>);
  const doors = () => ["Add layer", "Tools"].map((words) => all("button").find((button) => button.textContent.trim() === words)!).map((door) => [door.hasAttribute("disabled"), door.getAttribute("data-hint")]);
  expect(doors()).toEqual([[false, null], [false, "Tools"]]);
  await halt();
  expect(doors()).toEqual([[true, WAITS], [true, WAITS]]);
});

describe("the publish panel", () => {
  const map = (published: boolean) => ({ id: "m", name: "Survey", layers: [], updatedAt: "2026-12-30T00:00:00Z", published,
    publishToken: published ? "token" : null, publishedAt: published ? "2026-12-30T00:00:00Z" : null }) as unknown as MapWithLayers;
  const button = (words: string) => all("button").find((one) => one.textContent.trim() === words)!;

  it("publishes nothing, and says why", async () => {
    await show(<PublishPopover map={map(false)} onChange={nothing} />);
    expect(button("Publish map").hasAttribute("disabled")).toBe(false);
    await halt();
    expect(button("Publish map").hasAttribute("disabled")).toBe(true);
    expect(page.textContent).toContain(WAITS);
  });

  it("keeps the link and its embed of a public map, and does not unpublish it", async () => {
    await show(<PublishPopover map={map(true)} onChange={nothing} />);
    await halt();
    expect(["Copy link", "Embed", "Unpublish"].map((words) => button(words).hasAttribute("disabled"))).toEqual([false, false, true]);
  });
});

describe("the panel", () => {
  const TABS = [{ value: "layers", label: "Layers" }, { value: "widgets", label: "Widgets" }] as never;
  const took = vi.fn();
  function Settings() {
    const [typed, type] = useState("Roads");
    return <CollapsibleSection layerId="roads" name="viz" label="Visualization"><input aria-label="Title" value={typed} onChange={(e) => type(e.target.value)} onBlur={() => took(typed)} /></CollapsibleSection>;
  }
  const panel = () => show(<InspectorCard tabs={TABS} tab="widgets" onTab={nothing} sheet={null}><Settings /></InspectorCard>);
  beforeEach(() => took.mockClear());

  it("says once, over the settings, why they take nothing, and takes in what was being typed", async () => {
    await panel();
    expect(all("[data-map-waits]")).toHaveLength(0);
    await act(async () => all("input")[0].focus());
    await halt();
    expect(all("[data-map-waits]").map((line) => line.textContent)).toEqual([WAITS]);
    expect(all("fieldset")[0].hasAttribute("disabled")).toBe(true);
    expect(took).toHaveBeenCalledExactlyOnceWith("Roads");
  });

  it("still opens and closes a section, by the mouse and by the keys", async () => {
    await panel(); await halt();
    const head = () => all("[aria-expanded]")[0];
    // A real button would be off with the settings.
    expect([head().tagName, head().getAttribute("role"), head().getAttribute("tabindex")]).toEqual(["DIV", "button", "0"]);
    await act(async () => head().click());
    expect([head().getAttribute("aria-expanded"), all("input").length]).toEqual(["false", 0]);
  });
});

it.each<[string, Halt, string]>([
  ["a layer was removed", { kind: "removed", part: { kind: "layer", id: "l" }, name: "Hotspots", by: { kind: "other", name: "Jonas" } }, "Reload the map to change it. Jonas removed the layer “Hotspots”."],
  ["the person may only look", { kind: "ended" }, "You can no longer edit this map."],
  ["the map is gone", { kind: "gone" }, "This map is no longer available."],
])("gives the reason where %s", async (_name, why, says) => {
  await show(<AddLayerTrigger onOpen={nothing} />);
  await halt(why);
  expect(all("button")[0].getAttribute("data-hint")).toBe(says);
});
