import { act, useRef, useState, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { MapWithLayers } from "@/lib/metadata/maps";
import type { MapWidget } from "@/lib/widgets";
import { leaveWithout } from "../../auth/departure";
import { accountChanged, closePrivateState, openPrivateState } from "../../auth/private-state";
import { LONGEST } from "../../auth/typed-text";
import { aLayer, aMap } from "../../testing/a-map";
import { installStores, readable } from "../../testing/browser-store";
import { HostEvent } from "../../testing/dom-host";
import { mountForm } from "../../testing/field-host";
import { wire } from "../../workflow-canvas/fetch-wire";
import { MapStateCards } from "../unsaved/MapStateCards";
import { NOTHING_UNSAVED } from "../unsaved/marks";
import { useBuilderMutations } from "../use-builder-mutations";
import { useBuilderWidgets } from "../use-builder-widgets";
import { useWidgetListActions } from "../use-widget-list-actions";
import { WidgetsTab } from "../WidgetsTab";
import { useWidgetDrafts, type WidgetDrafts } from "./use-widget-drafts";

/**
 * What is typed for a map's widgets is there again after the page was loaded
 * anew, as typed and not saved, on the widgets as the server has them by then.
 * The saves are the builder's own, and a test answers each of them by hand.
 */
vi.mock("../../widgets/SortableCards", () => ({
  SortableCards: ({ ids, render }: { ids: string[]; render: (id: string, floating: boolean) => ReactNode }) => ids.map((id) => <div key={id}>{render(id, false)}</div>),
}));
vi.mock("../../server-wait", async (original) => ({ ...await original<typeof import("../../server-wait")>(), pause: async () => {} }));

const note = (id: string, title: string, text: string): MapWidget => ({ id, type: "note", layerId: null, title, field: null, agg: "count", aggField: null, unit: null, note: text, format: null, visible: true });
const ABOUT = note("w1", "About", "Counted by hand"), NEWS = note("w2", "News", "Nothing yet");
const TEXT = "Counted by the city", AT = "/api/maps/map";

let page: ReturnType<typeof mountForm>;
let net: ReturnType<typeof wire>;
let tab: Storage;
let editor: ReturnType<typeof useBuilderMutations>, drafts: WidgetDrafts;
let server: MapWithLayers;
/** What the map's stage shows. */
let visible: readonly MapWidget[];
let recovered: number;
beforeEach(() => {
  ({ tab } = installStores());
  openPrivateState("alice", "first");
  page = mountForm();
  net = wire();
  recovered = 0;
  vi.stubGlobal("fetch", net.fetch);
});
afterEach(() => { page.unmount(); closePrivateState(); vi.unstubAllGlobals(); });
const turn = async (work: () => void) => { await act(async () => { work(); await net.settle(); }); await page.settle(); };

function Editor() {
  const [map, setMap] = useState<MapWithLayers | null>(null);
  const rendersRef = useRef({});
  const mutations = useBuilderMutations({ mapId: "map", map, setMap, rendersRef, replaceRenders: async () => null, setSelectedId() {}, refreshLayer: async () => {} });
  const written = useWidgetDrafts(map, mutations);
  const { visibleWidgets } = useBuilderWidgets(map, written.preview);
  const actions = useWidgetListActions({ ...mutations, visibleWidgets, map, setMap, setTab() {}, drafts: written });
  hold(mutations, written, visibleWidgets);
  return map && <>
    <MapStateCards mapId="map" mutations={mutations} states={{ unsaved: NOTHING_UNSAVED, askLater() {} }} onRecovered={() => { recovered += 1; }} />
    <WidgetsTab map={map} drafts={written} onChange={actions.apply} onPublishedToggle={() => {}} />
  </>;
}
const hold = (mutations: typeof editor, written: WidgetDrafts, shown: readonly MapWidget[]) => { editor = mutations; drafts = written; visible = shown; };
/** A page opens on the map as the server has it. */
async function open(widgets: MapWidget[], nth = 0) {
  const revision = { editRevision: `r${nth}` };
  server = { ...aMap({ widgets, layers: [aLayer({ id: "stops", name: "Stops" })] }), ...revision };
  await page.render(<Editor key={`${nth}`} />);
  await turn(() => { void editor.applyMapResponse(server, false, Infinity); });
}
/** The document goes without a word, and the next one reads the map anew. */
let nth = 0;
async function reload(widgets: MapWidget[], session = "first") {
  page.document.defaultView!.dispatchEvent(new HostEvent("pagehide"));
  closePrivateState(false);
  await page.render(null);
  net = wire(); vi.stubGlobal("fetch", net.fetch);
  openPrivateState("alice", session);
  await open(widgets, nth += 1);
}
const head = (id: string) => page.one(`[data-widget-head="${id}"]`);
const unsaved = (id: string) => head(id).textContent.includes("Unsaved");
const waiting = () => page.all("[data-widget-waiting]");
const text = () => page.one("textarea");
const sent = () => net.pending("PATCH", AT);
const asks = () => { const leaving = new HostEvent("beforeunload", { cancelable: true }); page.document.defaultView!.dispatchEvent(leaving); return leaving.defaultPrevented; };
async function typed() {
  await open([ABOUT, NEWS]);
  await page.press(head("w1"));
  await page.type(text(), TEXT);
}
async function added() {
  await open([NEWS]);
  await page.press(page.one("[data-add-widget-row]"));
  await page.press(page.one('[data-add-type="note"]'));
  await page.type(text(), TEXT);
}

it("has a widget's text again, marked as not saved and not shown on the map, and sends nothing", async () => {
  await typed();
  await reload([ABOUT, NEWS]);
  expect([unsaved("w1"), unsaved("w2"), asks()]).toEqual([true, false, true]);
  expect(page.all("[data-widget-form]")).toHaveLength(0);
  expect(visible.map(({ note }) => note)).toEqual(["Counted by hand", "Nothing yet"]);
  await page.press(head("w1"));
  expect(text().value).toBe(TEXT);
  expect(sent()).toHaveLength(0);
  // And once more, with nothing typed since.
  await reload([ABOUT, NEWS]);
  await page.press(head("w1"));
  expect(text().value).toBe(TEXT);
});

it("has a new widget's text again, in a row that waits", async () => {
  await added();
  await reload([NEWS]);
  expect([waiting().length, visible.length]).toEqual([1, 1]);
  await page.press(waiting()[0]);
  expect(text().value).toBe(TEXT);
});

it("has what was typed for another kind again", async () => {
  await typed();
  await page.press(page.one('[data-add-type="formula"]'));
  await reload([ABOUT, NEWS]);
  await page.press(head("w1"));
  expect(page.one("[data-add-type][data-active]").getAttribute("data-add-type")).toBe("formula");
  await page.press(page.one('[data-add-type="note"]'));
  expect(text().value).toBe(TEXT);
});

describe("on a widget that somebody else, or the same person in another tab, has", () => {
  it("changed, keeps what was typed here and takes over the rest", async () => {
    await typed();
    await reload([{ ...ABOUT, title: "About the count" }, NEWS]);
    expect(unsaved("w1")).toBe(true);
    await page.press(head("w1"));
    expect([drafts.open!.draft.title, text().value]).toEqual(["About the count", TEXT]);
  });
  const BEN = { ...ABOUT, note: "Counted by Ben" };
  const line = () => page.all("[data-widget-outdated]").map((each) => each.textContent);
  const SAYS = ["This widget was changed since you began. Save writes over that, Cancel shows the new one."];
  it("changed in the very setting that was typed here, says so until it is saved", async () => {
    await typed();
    await reload([BEN, NEWS]);
    await page.press(head("w1"));
    expect([text().value, line()]).toEqual([TEXT, SAYS]);
    // Over more typing, which goes on from the newer widget, and another reload.
    await page.type(text(), `${TEXT} today`);
    expect(line()).toEqual(SAYS);
    await reload([BEN, NEWS]);
    await page.press(head("w1"));
    expect([text().value, line()]).toEqual([`${TEXT} today`, SAYS]);
    // Also where the save never arrived.
    await page.press(page.button("Save"));
    await reload([BEN, NEWS]);
    await page.press(head("w1"));
    expect([text().value, line()]).toEqual([`${TEXT} today`, SAYS]);
    await page.press(page.button("Save"));
    await turn(() => { const save = sent()[0]; save.ok({ ...server, ...(save.body as object), editRevision: "r-next" }); });
    await page.press(head("w1"));
    expect([text().value, line()]).toEqual([`${TEXT} today`, []]);
    await page.type(text(), "Once more");
    expect(line()).toEqual([]);
  });
  it("changed in the very setting that was typed here, shows the new one with Cancel", async () => {
    await typed();
    await reload([BEN, NEWS]);
    await page.press(head("w1"));
    await page.press(page.button("Cancel"));
    expect(visible[0].note).toBe("Counted by Ben");
    await page.press(head("w1"));
    expect([text().value, line()]).toEqual(["Counted by Ben", []]);
  });
  it("changed in another setting, says nothing, also once that one is typed over here", async () => {
    await typed();
    await reload([{ ...ABOUT, title: "About the count" }, NEWS]);
    await page.press(head("w1"));
    expect(line()).toEqual([]);
    await page.type(page.all("input")[0], "Mine after all");
    expect([drafts.open!.draft.title, line()]).toEqual(["Mine after all", []]);
  });
  it("turned into another kind, says that a save turns it back", async () => {
    await typed();
    await reload([{ ...ABOUT, type: "formula", layerId: "stops", note: null }, NEWS]);
    await page.press(head("w1"));
    expect([text().value, line()]).toEqual([TEXT, SAYS]);
  });
  it("deleted, keeps the text as one that waits to be added", async () => {
    await typed();
    await reload([NEWS]);
    expect(waiting()).toHaveLength(1);
    await page.press(waiting()[0]);
    expect([text().value, page.all("button").some((b) => b.textContent === "Add note")]).toEqual([TEXT, true]);
  });
  it("saved with the very same text, has nothing left to save", async () => {
    await typed();
    await reload([{ ...ABOUT, note: TEXT }, NEWS]);
    expect([unsaved("w1"), asks()]).toEqual([false, false]);
    await turn(() => {});
    expect(readable(tab)).not.toContain("Counted");
  });
});

describe("with its save on its way", () => {
  it("stands as typed and not saved where the save never arrived, and is not sent again", async () => {
    await typed();
    await page.press(page.button("Save"));
    expect(sent()).toHaveLength(1);
    await reload([ABOUT, NEWS]);
    expect([unsaved("w1"), sent().length]).toEqual([true, 0]);
    await page.press(head("w1"));
    expect(text().value).toBe(TEXT);
  });
  it("is over where the save arrived", async () => {
    await typed();
    await page.press(page.button("Save"));
    await reload([{ ...ABOUT, note: TEXT }, NEWS]);
    expect([unsaved("w1"), waiting().length]).toEqual([false, 0]);
  });
  it("is over for a new widget that arrived, also where somebody else has changed it since", async () => {
    await added();
    await page.press(page.button("Add note"));
    const [made] = (sent()[0].body as { widgets: MapWidget[] }).widgets.filter(({ id }) => id !== "w2");
    await reload([NEWS, { ...made, note: "Counted twice" }]);
    expect([unsaved(made.id), waiting().length, asks()]).toEqual([false, 0, false]);
    await page.press(head(made.id));
    expect(text().value).toBe("Counted twice");
  });
});

it("has a text again whose save was refused, although the page showed it as it was sent", async () => {
  await typed();
  await page.press(page.button("Save"));
  await turn(() => sent()[0].refuse(400, "invalid_request", "No."));
  await reload([ABOUT, NEWS]);
  expect(unsaved("w1")).toBe(true);
  await page.press(head("w1"));
  expect(text().value).toBe(TEXT);
});

it("keeps the other texts where one is too long to be kept", async () => {
  await typed();
  await page.press(head("w2"));
  await page.type(text(), "x".repeat(LONGEST));
  page.document.defaultView!.dispatchEvent(new HostEvent("pagehide"));
  expect(readable(tab)).not.toContain("xxx");
  await reload([ABOUT, NEWS]);
  expect([unsaved("w1"), unsaved("w2")]).toEqual([true, false]);
  await page.press(head("w1"));
  expect(text().value).toBe(TEXT);
});

describe("is out of the tab", () => {
  const gone = async () => {
    await turn(() => {});
    page.document.defaultView!.dispatchEvent(new HostEvent("pagehide"));
    expect(readable(tab)).not.toContain("by the city");
  };
  it("with Cancel, and the text of another widget stays", async () => {
    await typed();
    await page.press(head("w2"));
    await page.type(text(), "Open again");
    page.document.defaultView!.dispatchEvent(new HostEvent("pagehide"));
    await page.press(head("w1"));
    await page.press(page.button("Cancel"));
    // At once: a page can end without another word.
    expect(readable(tab)).not.toContain("by the city");
    await gone();
    expect(readable(tab)).toContain("Open again");
  });
  it("once it is stored", async () => {
    await typed();
    await page.press(page.button("Save"));
    await turn(() => { const save = sent()[0]; save.ok({ ...server, ...(save.body as object), editRevision: "r-next" }); });
    await gone();
  });
  it("with the session, whatever the page still draws", async () => {
    await typed();
    accountChanged();
    await gone();
  });
  it("in the account's next session", async () => {
    await typed();
    await reload([ABOUT, NEWS], "second");
    expect(unsaved("w1")).toBe(false);
    await gone();
  });
  it("where the person reloads a map that somebody else has changed, and was told what is lost", async () => {
    await typed();
    await turn(() => editor.sequence.halt());
    await page.press(page.button("Reload"));
    await turn(() => net.pending("GET", AT)[0].ok(server));
    for (const draw of net.pending("GET", "/api/layers/stops/render")) await turn(() => draw.ok({}));
    await page.settle();
    expect(recovered).toBe(1);
    await gone();
  });
  it("where the page itself has asked, and the document goes", async () => {
    await typed();
    page.document.defaultView!.dispatchEvent(new HostEvent("pagehide"));
    expect(readable(tab)).toContain(TEXT);
    leaveWithout("asked");
    await gone();
  });
});

it.each([["text", "about"], ["entries of another shape", [["w1", { draft: { title: 4 }, under: null }], ["w1"], null]], ["a kind nobody knows", [["w1", { draft: { ...ABOUT, type: "chart", titled: true }, under: ABOUT }]]]])("opens as ever where the tab holds %s", async (_, held) => {
  tab.setItem('dezfil:typed:alice.first:["map","widgets"]', JSON.stringify({ v: 1, at: 1, text: held }));
  await open([ABOUT, NEWS]);
  expect([unsaved("w1"), waiting().length, asks()]).toEqual([false, 0, false]);
});
