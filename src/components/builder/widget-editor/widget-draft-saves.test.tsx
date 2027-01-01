import { act, useRef, useState, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { MapWithLayers } from "@/lib/metadata/maps";
import type { MapWidget } from "@/lib/widgets";
import { aLayer, aMap } from "../../testing/a-map";
import { HostElement, HostEvent } from "../../testing/dom-host";
import { mountForm } from "../../testing/field-host";
import { wire } from "../../workflow-canvas/fetch-wire";
import type { MapChange } from "../unsaved/map-changes";
import { UnsavedMapProvider } from "../unsaved/marks";
import { useUnsaved } from "../unsaved/use-unsaved-map";
import { useBuilderMutations } from "../use-builder-mutations";
import { useBuilderWidgets } from "../use-builder-widgets";
import { useWidgetListActions } from "../use-widget-list-actions";
import { WidgetsTab } from "../WidgetsTab";
import { useWidgetDrafts, type WidgetDrafts } from "./use-widget-drafts";

/**
 * What becomes of the text typed for a widget once it is saved: it is not lost
 * before the server has it, whatever else happens to the widget meanwhile. The
 * saves are the builder's own, and a test answers each of them by hand.
 */
vi.mock("../../widgets/SortableCards", () => ({
  SortableCards: ({ ids, render }: { ids: string[]; render: (id: string, floating: boolean) => ReactNode }) => ids.map((id) => <div key={id}>{render(id, false)}</div>),
}));
vi.mock("../../server-wait", async (original) => ({ ...await original<typeof import("../../server-wait")>(), pause: async () => {} }));

const note = (id: string, title: string, text: string): MapWidget => ({ id, type: "note", layerId: null, title, field: null, agg: "count", aggField: null, unit: null, note: text, format: null, visible: true });
const ABOUT = note("w1", "About", "Counted by hand"), NEWS = note("w2", "News", "Nothing yet");
const COUNT: MapWidget = { ...note("w1", "Stops", ""), type: "formula", layerId: "stops", note: null };
const STOPS = aLayer({ id: "stops", name: "Stops" });
const AT = "/api/maps/map";
const proto = HostElement.prototype as unknown as Record<string, unknown>;

let page: ReturnType<typeof mountForm>;
let net: ReturnType<typeof wire>;
let editor: ReturnType<typeof useBuilderMutations>;
let drafts: WidgetDrafts;
/** The map as this page shows it, and as the server has it. */
let shown: MapWithLayers, server: MapWithLayers;
/** What the card before a reload would list: each fact, and the text it offers. */
let offered: (string | undefined)[][];
const see = (at: { editor: typeof editor; drafts: WidgetDrafts; map: MapWithLayers; changes: readonly MapChange[] }) => {
  ({ editor, drafts, map: shown } = at);
  offered = at.changes.map(({ name, facts, copy }) => [name, facts.join(" "), copy]);
};

beforeEach(() => {
  page = mountForm();
  net = wire();
  proto.getBoundingClientRect = () => ({ top: 200, left: 300, bottom: 224, right: 324, width: 24, height: 24 });
  Object.assign(page.document.defaultView!, { innerWidth: 1440, innerHeight: 900 });
  vi.stubGlobal("fetch", (input: string, init?: RequestInit) => (input.endsWith("/fields")
    ? Promise.resolve(Response.json({ filterable: [{ name: "riders", type: "BIGINT", kind: "numeric" }] })) : net.fetch(input, init)));
});
afterEach(() => { page.unmount(); delete proto.getBoundingClientRect; vi.unstubAllGlobals(); });

const turn = async (work: () => void) => { await act(async () => { work(); await net.settle(); }); await page.settle(); };

async function open(widgets: MapWidget[], layers = [STOPS]) {
  const first = { ...aMap({ widgets, layers }), editRevision: "r0" };
  server = first;
  function Page() {
    const [map, setMap] = useState<MapWithLayers | null>(first);
    const rendersRef = useRef({});
    const mutations = useBuilderMutations({ mapId: "map", map, setMap, rendersRef, replaceRenders: async () => null, setSelectedId() {}, refreshLayer: async () => {} });
    const written = useWidgetDrafts(map, mutations);
    const { visibleWidgets } = useBuilderWidgets(map, written.preview);
    const actions = useWidgetListActions({ ...mutations, visibleWidgets, map, setMap, setTab() {}, drafts: written });
    const unsaved = useUnsaved({ stale: mutations.stale, lost: false, kept: mutations.kept, saved: mutations.savedMap, held: map, typed: {}, open: written.typed });
    see({ editor: mutations, drafts: written, map: map!, changes: unsaved.changes });
    return <UnsavedMapProvider value={{ ...unsaved, saver: undefined, ask: null }}>
      <WidgetsTab map={map!} drafts={written} onChange={actions.apply} onPublishedToggle={() => {}} />
    </UnsavedMapProvider>;
  }
  await page.render(<Page />);
  await turn(() => editor.applyMapResponse(first, false, Infinity));
}

/** The save whose turn it is; the page sends one at a time. */
const sent = () => {
  const [save, ...more] = net.pending("PATCH", AT);
  expect([save === undefined, more.length], "one save is on its way").toEqual([false, 0]);
  return save;
};
let version = 0;
const newest = (change: object) => (server = { ...server, ...change, editRevision: `r${++version}` } as MapWithLayers);
const stored = (as: (body: Partial<MapWithLayers>) => object = (body) => body) => turn(() => { const save = sent(); save.ok(newest(as(save.body as object))); });
/** The server takes this one save not, and the map can still be changed. */
const refused = () => turn(() => sent().refuse(400, "column_unavailable", "The layer has no such column."));
/** Somebody else was faster: the page finds its save not stored, and stops. */
const tooLate = async (theirs: Partial<MapWithLayers> = {}) => {
  await turn(() => sent().refuse(409, "stale_revision", "The map has changed."));
  await turn(() => net.pending("GET", AT)[0].ok({ ...server, ...theirs, editRevision: "theirs" }));
  expect(editor.stale).toBe(true);
};
const again = () => turn(() => void editor.drafts.again("map"));
/** Undo or Redo is pressed, and the map is then this. */
async function step(direction: "undo" | "redo", to: Partial<MapWithLayers>) {
  const target = { eligible: true as const, reason: null, steps: [] };
  const history = () => ({ canUndo: true, canRedo: true, editRevision: editor.sequence.revision, undoTarget: target, redoTarget: target }) as never;
  await turn(() => editor.setHistory(history()));
  await turn(() => void editor.applyHistory(direction));
  const [press] = net.pending("POST", `${AT}/${direction}`);
  await turn(() => { const map = newest(to); press.ok({ ...map, history: history() }); });
}

const head = (id: string) => page.one(`[data-widget-head="${id}"]`);
const form = () => page.one("[data-widget-form]");
const values = () => [...form().querySelectorAll("input"), ...form().querySelectorAll("textarea")].map((field) => field.value);
const field = (value: string) => [...form().querySelectorAll("input"), ...form().querySelectorAll("textarea")].find((each) => each.value === value)!;
const kind = (name: string) => page.press(page.one(`[data-add-type="${name}"]`));
const unsaved = (id: string) => head(id).textContent.includes("Unsaved");
const waiting = () => page.all("[data-widget-waiting]");
const asks = () => {
  const leaving = new HostEvent("beforeunload", { cancelable: true });
  page.document.defaultView!.dispatchEvent(leaving);
  return leaving.defaultPrevented;
};
const remove = async (title: string, type = "widget") => {
  await page.press(page.button(`${type === "note" ? "Note" : "Widget"} menu for ${title}`));
  await page.press(page.all('[role="menuitem"]').find((each) => each.textContent === `Delete ${type}`)!);
};
const TEXT = "Counted by the city";
const WAITS = (name: string) => [name, `Typed for Note: “${TEXT}”.`, TEXT];

/** A number is open, a text for Note is typed in it, and Number is shown again. */
async function typedForNote(rename = true) {
  await page.press(head("w1"));
  await kind("note");
  await page.type(page.all("textarea")[0], TEXT);
  await kind("formula");
  if (rename) await page.type(field("Stops"), "All stops");
}
const noteIn = async () => { await kind("note"); return page.all("textarea")[0].value; };

describe("a widget that is opened again while its save is on its way", () => {
  it.each([["its row", () => page.press(head("w1"))], ["its card on the map", () => turn(() => drafts.show("w1"))]])("keeps the text that waits for another kind, where somebody else saved first: from %s", async (_, openAgain) => {
    await open([COUNT]);
    await typedForNote();
    await page.press(page.button("Save"));
    await openAgain();
    expect([unsaved("w1"), asks()], "on its way").toEqual([false, false]);
    await tooLate();
    expect(offered).toEqual([["Widget All stops", "Changed.", undefined], WAITS("Widget All stops")]);
  });

  it.each([["open", false], ["closed again", true]])("keeps that text where the save is refused, %s", async (_, closed) => {
    await open([COUNT]);
    await typedForNote();
    await page.press(page.button("Save"));
    await page.press(head("w1"));
    if (closed) await page.press(head("w1"));
    await refused();
    expect(unsaved("w1")).toBe(true);
    if (closed) await page.press(head("w1"));
    expect(await noteIn()).toBe(TEXT);
  });

  it("is as it was stored, once it is, and holds what was typed since", async () => {
    await open([COUNT]);
    await typedForNote();
    await page.press(page.button("Save"));
    await page.press(head("w1"));
    await stored();
    expect([unsaved("w1"), asks(), values()[0]]).toEqual([false, false, "All stops"]);
    expect(await noteIn(), "it went with the save, as ever").toBe("");
    await kind("formula");
    await page.type(field("All stops"), "Every stop");
    await page.press(page.button("Save"));
    await page.press(head("w1"));
    await page.type(field("Every stop"), "Each stop");
    await stored();
    expect([values()[0], unsaved("w1"), asks()]).toEqual(["Each stop", true, true]);
    // What was stored is the server's by now: an Undo takes that back, and
    // leaves what was typed since.
    await page.press(page.button("Cancel"));
    await step("undo", { widgets: [COUNT] });
    expect([unsaved("w1"), shown.widgets[0].title]).toEqual([false, "Stops"]);
  });
});

describe("a text whose save was refused", () => {
  const typed = async () => {
    await open([ABOUT, NEWS]);
    await page.press(head("w1"));
    await page.type(field("Counted by hand"), TEXT);
    await page.press(page.button("Save"));
  };

  it.each([["before it is deleted", true], ["after it is deleted", false]])("is there again once an Undo brings its widget back, refused %s", async (_, before) => {
    await typed();
    if (before) await refused();
    await remove("About", "note");
    if (!before) await refused();
    await stored();
    expect([shown.widgets.map(({ id }) => id), waiting().length, asks()]).toEqual([["w2"], 0, false]);
    await step("undo", { widgets: [ABOUT, NEWS] });
    expect([shown.widgets[0].note, unsaved("w1"), asks()]).toEqual(["Counted by hand", true, true]);
    await page.press(head("w1"));
    expect(values()).toContain(TEXT);
  });

  it("is there again with what waits for another kind", async () => {
    await open([ABOUT, NEWS]);
    await page.press(head("w1"));
    await page.type(field("Counted by hand"), TEXT);
    await kind("formula");
    await page.type(field("About"), "Stops");
    await page.press(page.button("Save"));
    await refused();
    await remove("Stops");
    await stored();
    await step("undo", { widgets: [ABOUT, NEWS] });
    expect(unsaved("w1")).toBe(true);
    await page.press(head("w1"));
    expect([page.one("[data-add-type][data-active]").getAttribute("data-add-type"), values()[0]]).toEqual(["formula", "Stops"]);
    expect(await noteIn()).toBe(TEXT);
  });

  it("is there again although its editor was opened, and left, in between", async () => {
    await typed();
    await refused();
    await page.press(head("w1"));
    await page.press(page.button("Cancel"));
    await page.press(head("w1"));
    await page.press(head("w1"));
    await remove("About", "note");
    await stored();
    await step("undo", { widgets: [ABOUT, NEWS] });
    await page.press(head("w1"));
    expect(values()).toContain(TEXT);
  });

  it("goes where the person takes the refused change back", async () => {
    await typed();
    await refused();
    await page.press(head("w1"));
    await turn(() => editor.dismissKept("map"));
    expect([shown.widgets[0].note, unsaved("w1"), asks(), values()]).toEqual(["Counted by hand", false, false, ["About", "Counted by hand"]]);
    await remove("About", "note");
    await stored();
    await step("undo", { widgets: [ABOUT, NEWS] });
    expect([unsaved("w1"), asks()]).toEqual([false, false]);
  });

  it("is not there again where a later try is stored, and that is undone", async () => {
    await typed();
    await refused();
    await page.press(head("w1"));
    await page.press(page.button("Cancel"));
    await page.press(head("w1"));
    await page.press(head("w1"));
    await again();
    await stored();
    expect([shown.widgets[0].note, unsaved("w1")]).toEqual([TEXT, false]);
    await step("undo", { widgets: [ABOUT, NEWS] });
    expect([shown.widgets[0].note, unsaved("w1"), asks()]).toEqual(["Counted by hand", false, false]);
  });
});

describe("a widget that is off the map for a while", () => {
  it.each([
    ["an Undo of what made it", { widgets: [NEWS] }],
    ["its layer", { widgets: [NEWS], layers: [] }],
  ])("has the text again that waited for another kind: it went with %s", async (_, without) => {
    await open([COUNT, NEWS]);
    await typedForNote();
    await page.press(page.button("Save"));
    await refused();
    await step("undo", without);
    expect([waiting().length, asks()], "what is typed for it waits in a row").toEqual([1, true]);
    await step("redo", { widgets: [COUNT, NEWS], layers: [STOPS] });
    expect([waiting().length, unsaved("w1")]).toEqual([0, true]);
    await page.press(head("w1"));
    expect(await noteIn()).toBe(TEXT);
  });

  it("leaves all that was typed where the assistant deletes it before the save", async () => {
    await open([COUNT, NEWS]);
    await typedForNote();
    await turn(() => void editor.turn(async () => {}));
    await page.press(page.button("Save"));
    await turn(() => net.pending("GET", AT)[0].ok(newest({ widgets: [NEWS] })));
    await stored();
    expect(shown.widgets).toEqual([NEWS]);
    expect([waiting().map((row) => row.textContent), asks()]).toEqual([[expect.stringContaining("All stops")], true]);
    await page.press(waiting()[0]);
    expect(values()[0]).toBe("All stops");
    expect(await noteIn()).toBe(TEXT);
  });
});

describe("a text that waits for another kind, where the shown one is saved as it was", () => {
  it("is offered where the save is refused after an earlier one was stored", async () => {
    await open([COUNT]);
    await turn(() => void editor.patchMap({ name: "Lines" }));
    await typedForNote(false);
    await page.press(page.button("Save"));
    await stored();
    expect([unsaved("w1"), asks()], "on its way").toEqual([false, false]);
    await tooLate({ widgets: [{ ...COUNT, visible: false }] });
    expect(offered).toEqual([WAITS("Widget Stops")]);
  });

  it("goes with the save, also while another change of the map stands refused", async () => {
    await open([COUNT]);
    await turn(() => void editor.patchMap({ name: "Lines" }));
    await refused();
    await typedForNote(false);
    await page.press(page.button("Save"));
    expect([net.pending("PATCH", AT).length, unsaved("w1"), asks()]).toEqual([0, false, false]);
    await page.press(head("w1"));
    expect(await noteIn(), "it is over, and not on its way for ever").toBe("");
  });

  it("goes with the save where a refused title is typed back", async () => {
    await open([COUNT]);
    await typedForNote();
    await page.press(page.button("Save"));
    await refused();
    await page.press(head("w1"));
    await page.type(field("All stops"), "Stops");
    await page.press(page.button("Save"));
    expect([unsaved("w1"), asks()]).toEqual([false, false]);
    await page.press(head("w1"));
    expect([values()[0], await noteIn()], "it is over, and not on its way for ever").toEqual(["Stops", ""]);
    await page.press(page.button("Cancel"));
    await turn(() => void editor.patchMap({ name: "Lines" }));
    await tooLate();
    expect(offered).toEqual([["Map name", "Renamed to “Lines”.", "Lines"]]);
  });
});

describe("a save that waits behind the assistant's turn, on a page that stops meanwhile", () => {
  /** The turn goes on until this is called, also once the page has stopped. */
  let ends: () => void;
  const begins = () => turn(() => void editor.turn(() => new Promise<void>((resolve) => { ends = resolve; })));

  it.each([["with its title", true, [["Widget All stops", "Changed.", undefined], WAITS("Widget All stops")]], ["as it was", false, [WAITS("Widget Stops")]]])("has its text in the list before a reload, the shown kind saved %s", async (_, rename, list) => {
    await open([COUNT]);
    await begins();
    await typedForNote(rename);
    await page.press(page.button("Save"));
    expect([unsaved("w1"), asks()], "on its way").toEqual([false, false]);
    await turn(() => editor.sequence.halt());
    expect([offered, unsaved("w1"), asks()], "while the turn goes on").toEqual([list, true, true]);
    await turn(() => ends());
    expect([offered, unsaved("w1"), asks()], "and after it").toEqual([list, true, true]);
    // Its save has heard so too, and is not on its way: Cancel gives it up.
    await page.press(head("w1"));
    await page.press(page.button("Cancel"));
    expect([JSON.stringify(offered).includes(TEXT), asks()]).toEqual([false, false]);
  });

  it("has the text of a widget in it that was saved and then deleted", async () => {
    await open([ABOUT, NEWS]);
    await begins();
    await page.press(head("w1"));
    await page.type(field("Counted by hand"), TEXT);
    await page.press(page.button("Save"));
    await remove("About", "note");
    await turn(() => editor.sequence.halt());
    const list = [["Note About", "Removed.", undefined], WAITS("Note About")];
    expect([offered, asks()], "while the turn goes on").toEqual([list, true]);
    await turn(() => ends());
    expect([offered, asks()], "and after it").toEqual([list, true]);
  });
});

describe("an empty note that is looked at in a number's editor", () => {
  it("does not get the caption that the number has by now", async () => {
    await open([COUNT]);
    await page.press(head("w1"));
    await kind("note");
    await step("redo", { widgets: [{ ...COUNT, note: "As of 2026" }] });
    expect([page.all("textarea")[0].value, page.button("Save").disabled]).toEqual(["", true]);
    await kind("formula");
    expect(values()).toContain("As of 2026");
  });
});

describe("a text that waits for another kind", () => {
  const another = () => turn(() => void editor.patchMap({ name: "Lines" }));
  const NAME = ["Map name", "Renamed to “Lines”.", "Lines"];
  const saved = async () => { await open([COUNT, NEWS]); await typedForNote(); await page.press(page.button("Save")); };

  it("is offered with its kind while it is typed, and the shown one's own beside it", async () => {
    await open([ABOUT]);
    await page.press(head("w1"));
    await page.type(field("Counted by hand"), TEXT);
    await kind("formula");
    await another();
    await tooLate();
    expect(offered).toEqual([["Widget About", "Changed.", undefined], WAITS("Widget About"), NAME]);
    await kind("note");
    expect(offered).toEqual([["Note About", "Changed.", TEXT], NAME]);
  });

  it("is offered for a new widget as well", async () => {
    await open([]);
    await page.press(page.one("[data-add-widget-row]"));
    await kind("note");
    await page.type(page.all("textarea")[0], TEXT);
    await kind("formula");
    await page.press(page.button("Add widget"));
    await tooLate();
    expect(offered).toEqual([["Widget Row count", "Added.", undefined], WAITS("Widget Row count")]);
  });

  it("goes with the save once that is stored, whatever is refused later", async () => {
    await saved();
    await stored();
    await another();
    await tooLate();
    expect(offered).toEqual([NAME]);
  });

  it("is offered where the save was too late, and in the editor where it was refused", async () => {
    await saved();
    expect([page.all("[data-widget-form]").length, unsaved("w1"), asks()], "on its way").toEqual([0, false, false]);
    await refused();
    expect([unsaved("w1"), asks()]).toEqual([true, true]);
    await page.press(head("w1"));
    expect(await noteIn()).toBe(TEXT);
    await kind("formula");
    await page.press(head("w1"));
    await another();
    await tooLate();
    expect(offered).toEqual([["Widget All stops", "Changed.", undefined], WAITS("Widget All stops"), NAME]);
  });

  it.each([["closed", false], ["open", true]])("goes with a later try that is stored, its editor %s", async (_, shownOpen) => {
    await saved();
    await refused();
    if (shownOpen) await page.press(head("w1"));
    await again();
    expect(unsaved("w1"), "until then it stands").toBe(true);
    await stored();
    expect([shown.widgets[0].title, unsaved("w1"), asks()]).toEqual(["All stops", false, false]);
    if (!shownOpen) await page.press(head("w1"));
    expect([values()[0], await noteIn()]).toEqual(["All stops", ""]);
  });

  it("stays for the one widget whose save is refused, and goes for the other", async () => {
    await open([COUNT, { ...COUNT, id: "w2", title: "Lines" }]);
    await typedForNote();
    await page.press(page.button("Save"));
    await page.press(head("w2"));
    await kind("note");
    await page.type(page.all("textarea")[0], "Drawn by hand");
    await kind("formula");
    await page.type(field("Lines"), "All lines");
    await page.press(page.button("Save"));
    await refused();
    await stored();
    expect([unsaved("w1"), unsaved("w2")]).toEqual([true, false]);
    await turn(() => void editor.patchMap({ name: "Berlin by bus" }));
    await tooLate();
    expect(offered.slice(0, 2)).toEqual([["Widget All stops", "Changed.", undefined], WAITS("Widget All stops")]);
    expect(JSON.stringify(offered)).not.toContain("Drawn by hand");
  });

  it.each([
    ["with a key left out", (each: MapWidget) => Object.fromEntries(Object.entries(each).filter(([name]) => name !== "aggField"))],
    ["with its words in another form", (each: MapWidget) => ({ ...each, title: each.title.toUpperCase() })],
  ])("goes with the save that is answered %s", async (_, form) => {
    await saved();
    await stored(({ widgets }) => ({ widgets: widgets!.map((each) => (each.id === "w1" ? form(each) : each)) }));
    expect([unsaved("w1"), asks()]).toEqual([false, false]);
  });

  it("goes with the save of a widget that is hidden right after it", async () => {
    await saved();
    await page.press(page.button("Hide widget All stops"));
    await stored();
    await stored();
    expect([shown.widgets[0].visible, unsaved("w1"), asks()]).toEqual([false, false, false]);
  });

  it("goes where the refused change is taken back, unless more was typed since", async () => {
    await saved();
    await refused();
    await turn(() => editor.dismissKept("map"));
    expect([shown.widgets[0].title, unsaved("w1"), asks()]).toEqual(["Stops", false, false]);
    await typedForNote();
    await page.press(page.button("Save"));
    await refused();
    await page.press(head("w1"));
    await page.type(field("All stops"), "Each stop");
    await turn(() => editor.dismissKept("map"));
    expect([unsaved("w1"), values()[0], await noteIn()]).toEqual([true, "Each stop", TEXT]);
  });

  it("goes with a new widget once a later try has added that", async () => {
    await open([]);
    await page.press(page.one("[data-add-widget-row]"));
    await kind("note");
    await page.type(page.all("textarea")[0], TEXT);
    await kind("formula");
    await page.press(page.button("Add widget"));
    await refused();
    const [{ id }] = shown.widgets;
    expect([unsaved(id), waiting().length]).toEqual([true, 0]);
    await page.press(head(id));
    expect(await noteIn()).toBe(TEXT);
    await kind("formula");
    await page.press(head(id));
    await again();
    await stored();
    expect([unsaved(id), asks()]).toEqual([true, true]);
    await page.press(head(id));
    await page.press(page.button("Save"));
    await stored();
    expect([unsaved(id), asks()]).toEqual([false, false]);
  });

  it("goes with a later save, which brings the refused change along", async () => {
    await saved();
    await refused();
    await page.press(head("w1"));
    await page.type(form().querySelectorAll("select").at(-1)!, "compact");
    await page.press(page.button("Save"));
    await stored();
    expect([shown.widgets[0].title, shown.widgets[0].format, unsaved("w1"), asks()]).toEqual(["All stops", "compact", false, false]);
  });

  describe("whose refused save is pressed again with nothing new in it", () => {
    const pressedAgain = async () => {
      await saved();
      await refused();
      await page.press(head("w1"));
      await page.press(page.button("Save"));
      expect((sent().body as { widgets: MapWidget[] }).widgets, "it is sent again").toEqual([{ ...COUNT, title: "All stops" }, NEWS]);
    };

    it("goes once that is stored", async () => {
      await pressedAgain();
      expect(asks(), "on its way").toBe(false);
      await stored();
      expect([shown.widgets[0].title, editor.kept, unsaved("w1"), asks()]).toEqual(["All stops", null, false, false]);
      await page.press(head("w1"));
      expect(await noteIn()).toBe("");
    });

    it("stays where it is refused again, also when the assistant then changes the widget", async () => {
      await pressedAgain();
      await refused();
      expect([unsaved("w1"), editor.kept!.lanes[0].count]).toEqual([true, 1]);
      await turn(() => void editor.turn(async () => {}));
      await turn(() => net.pending("GET", AT)[0].ok(newest({ widgets: [{ ...COUNT, format: "compact" }, NEWS] })));
      expect([shown.widgets[0].title, editor.stale, unsaved("w1"), asks()]).toEqual(["Stops", false, true, true]);
      await page.press(head("w1"));
      expect([values()[0], await noteIn()]).toEqual(["All stops", TEXT]);
    });

    it.each([["a later try is stored", async () => { await again(); await stored(); }, "All stops"], ["the change is taken back", () => turn(() => editor.dismissKept("map")), "Stops"]])("goes where it is refused again and %s", async (_, then, title) => {
      await pressedAgain();
      await refused();
      await then();
      expect([shown.widgets[0].title, unsaved("w1"), asks()]).toEqual([title, false, false]);
      await page.press(head("w1"));
      expect(await noteIn()).toBe("");
    });

    it("comes back with its widget, deleted after that and brought back by Undo", async () => {
      await pressedAgain();
      await refused();
      await remove("All stops");
      await stored();
      await step("undo", { widgets: [COUNT, NEWS] });
      await page.press(head("w1"));
      expect([values()[0], await noteIn()]).toEqual(["All stops", TEXT]);
    });
  });

  describe("whose refused save a later change of the widget takes along", () => {
    const hidden = async () => { await saved(); await refused(); await page.press(page.button("Hide widget All stops")); };
    const over = async (title: string, visible: boolean) => {
      expect([shown.widgets[0].title, shown.widgets[0].visible, editor.kept, unsaved("w1"), asks()]).toEqual([title, visible, null, false, false]);
      await page.press(head("w1"));
      expect(await noteIn()).toBe("");
    };

    it("goes once that change is stored", async () => {
      await hidden();
      await stored();
      await over("All stops", false);
    });

    it.each([["a later try is stored", async () => { await again(); await stored(); }, "All stops", false], ["both are taken back", () => turn(() => editor.dismissKept("map")), "Stops", true]])("goes where that is refused too and %s", async (_, then, title, visible) => {
      await hidden();
      await refused();
      expect([unsaved("w1"), asks()]).toEqual([true, true]);
      await then();
      await over(title, visible);
    });

    it("comes back with its widget where that change was a deletion, refused and taken back", async () => {
      await saved();
      await refused();
      await remove("All stops");
      await refused();
      await turn(() => editor.dismissKept("map"));
      expect([shown.widgets[0].title, unsaved("w1"), asks()]).toEqual(["Stops", true, true]);
      await page.press(head("w1"));
      expect([values()[0], await noteIn()]).toEqual(["All stops", TEXT]);
    });
  });

  it("leaves what the assistant changes before the save goes out, where the shown kind is saved as it was", async () => {
    await open([COUNT, NEWS]);
    await typedForNote(false);
    await turn(() => void editor.turn(async () => {}));
    await page.press(page.button("Save"));
    await turn(() => net.pending("GET", AT)[0].ok(newest({ widgets: [{ ...COUNT, format: "compact" }, NEWS] })));
    await stored();
    expect([shown.widgets[0].format, unsaved("w1")]).toEqual(["compact", false]);
  });

  it("is given up with Cancel, which only closes an editor whose save is on its way", async () => {
    await saved();
    await page.press(head("w1"));
    await page.press(page.button("Cancel"));
    await refused();
    await page.press(head("w1"));
    expect(await noteIn()).toBe(TEXT);
    await page.press(page.button("Cancel"));
    await page.press(head("w1"));
    expect([values()[0], await noteIn()], "the refused title stands on the page").toEqual(["All stops", ""]);
  });
});

describe("a text typed for a widget that is deleted", () => {
  it("is offered where somebody else saved before the deletion, with its own words", async () => {
    await open([ABOUT, NEWS]);
    await page.press(head("w1"));
    await page.type(field("Counted by hand"), TEXT);
    await remove("About", "note");
    expect([waiting().length, asks()], "it goes with its widget").toEqual([0, false]);
    await tooLate();
    expect(offered).toEqual([["Note About", "Removed.", undefined], WAITS("Note About")]);
    expect([waiting().length, asks()]).toEqual([0, true]);
  });

  it("is offered too where its own save was the one that came too late", async () => {
    await open([COUNT, NEWS]);
    await typedForNote();
    await page.type(page.all("input")[1], "stops");
    await page.press(page.button("Save"));
    await remove("All stops");
    await tooLate();
    expect(offered).toEqual([["Widget Stops", "Removed.", undefined], ["Widget Stops", "Typed for Number: “All stops”, “stops”.", "All stops\nstops"], WAITS("Widget Stops")]);
  });

  it("is no matter where nothing was typed, or the deletion is stored", async () => {
    await open([ABOUT, NEWS]);
    await page.press(head("w1"));
    await page.type(field("Counted by hand"), TEXT);
    await remove("About", "note");
    await stored();
    await page.press(head("w2"));
    await remove("News", "note");
    await tooLate();
    expect([offered, asks()]).toEqual([[["Note News", "Removed.", undefined]], false]);
  });
});
