import { useMemo, useState, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { MapWithLayers } from "@/lib/metadata/maps";
import { MAX_WIDGETS, type MapWidget } from "@/lib/widgets";
import { aLayer, aMap } from "../../testing/a-map";
import { HostElement, HostEvent } from "../../testing/dom-host";
import { mountForm } from "../../testing/field-host";
import { WidgetsTabHost } from "../../testing/widgets-tab";
import { typedKnown, unsavedKnown } from "../../unsaved-note";
import { notStored } from "../not-stored";
import { mapChanges } from "../unsaved/map-changes";
import { NOTHING_UNSAVED, UnsavedMapProvider } from "../unsaved/marks";

/**
 * What is typed in a widget's editor stays with its widget until it is saved
 * or somebody discards it: whatever else is opened, and whatever becomes of
 * the widget meanwhile. The builder is stood in for by its state of the tab.
 */
vi.mock("../../widgets/SortableCards", () => ({
  SortableCards: ({ ids, render }: { ids: string[]; render: (id: string, floating: boolean) => ReactNode }) => ids.map((id) => <div key={id}>{render(id, false)}</div>),
}));

const note = (id: string, title: string, text: string): MapWidget => ({ id, type: "note", layerId: null, title, field: null, agg: "count", aggField: null, unit: null, note: text, format: null, visible: true });
const ABOUT = note("w1", "About", "Counted by hand"), NEWS = note("w2", "News", "Nothing yet");
const proto = HostElement.prototype as unknown as Record<string, unknown>;

let page: ReturnType<typeof mountForm>;
/** What the page holds, and what a test changes of it. */
let set: (change: { widgets?: MapWidget[]; layers?: MapWithLayers["layers"]; focus?: { id: string; nonce: number }; shown?: boolean; refused?: "newer" | "failed" | null; stored?: MapWidget[] }) => Promise<void>;
let widgets: MapWidget[];
/** What the card before a reload would list: each fact, and the text it offers. */
let offered: () => (string | undefined)[][];
/** Whether the publish panel and the preview say that something is not in the map. */
let leftOut: () => boolean;
let previewed: MapWidget | null;
beforeEach(() => {
  page = mountForm();
  previewed = null;
  proto.getBoundingClientRect = () => ({ top: 200, left: 300, bottom: 224, right: 324, width: 24, height: 24 });
  Object.assign(page.document.defaultView!, { innerWidth: 1440, innerHeight: 900 });
  vi.stubGlobal("fetch", vi.fn(async () => Response.json({ filterable: [{ name: "riders", type: "BIGINT", kind: "numeric" }] })));
});
afterEach(() => { page.unmount(); delete proto.getBoundingClientRect; vi.unstubAllGlobals(); });

async function open(first: MapWidget[], layers: MapWithLayers["layers"] = []) {
  let change!: (next: object) => void;
  function Page() {
    const [state, setState] = useState<{ widgets: MapWidget[]; layers: MapWithLayers["layers"]; focus: { id: string; nonce: number } | null; shown: boolean; refused: "newer" | "failed" | null; stored: MapWidget[] }>(
      { widgets: first, layers, focus: null, shown: true, refused: null, stored: first });
    const [typed, setTyped] = useState<readonly MapWidget[] | null>(null);
    change = (next) => setState((now) => ({ ...now, ...next }));
    widgets = state.widgets;
    const held = aMap({ widgets: state.widgets, layers: state.layers }), saved = useMemo(() => aMap({ widgets: state.stored, layers: state.layers }), [state.stored, state.layers]);
    const changes = mapChanges({ saved, held, typed: {}, open: typed });
    offered = () => changes.map(({ name, facts, copy }) => [name, facts.join(" "), copy]);
    leftOut = () => notStored({ listed: [], saved: null, held, typed: {}, open: typed, failures: {} });
    return <UnsavedMapProvider value={state.refused ? { ...NOTHING_UNSAVED, changes } : NOTHING_UNSAVED}>
      <WidgetsTabHost map={held} focus={state.focus} shown={state.shown} onTyped={setTyped}
        saves={{ acceptedMap: saved, stale: state.refused === "newer", kept: state.refused === "failed" ? { saved, held, lanes: [] } : null }}
        onChange={(next) => change({ widgets: next })} onPreview={(widget) => { previewed = widget; }} onPublishedToggle={() => {}} />
    </UnsavedMapProvider>;
  }
  await page.render(<Page />);
  set = async (next) => { const { act } = await import("react"); await act(async () => change(next)); await page.settle(); };
}
const head = (id: string) => page.one(`[data-widget-head="${id}"]`);
const forms = () => page.all("[data-widget-form]").length;
const values = () => [...page.all("input"), ...page.all("textarea")].map((field) => field.value);
const field = (value: string) => [...page.all("input"), ...page.all("textarea")].find((each) => each.value === value)!;
const unsaved = (id: string) => head(id).textContent.includes("Unsaved");
/** The rows under the list, of widgets that are not on the map. */
const waiting = () => page.all("[data-widget-waiting]");
/** Whether the browser asks before the page goes. */
const asks = () => {
  const leaving = new HostEvent("beforeunload", { cancelable: true });
  page.document.defaultView!.dispatchEvent(leaving);
  return leaving.defaultPrevented;
};
const choose = async (menu: string, item: string) => {
  await page.press(page.button(menu));
  await page.press(page.all('[role="menuitem"]').find((each) => each.textContent === item)!);
};

describe("text typed for a widget", () => {
  it("stays when its row is closed, which says that it is not saved", async () => {
    await open([ABOUT, NEWS]);
    await page.press(head("w1"));
    expect([unsaved("w1"), asks(), unsavedKnown()], "only opened").toEqual([false, false, false]);
    await page.type(field("Counted by hand"), "Counted by the city");
    await page.press(head("w1"));
    expect([forms(), unsaved("w1"), unsaved("w2")]).toEqual([0, true, false]);
    expect([asks(), unsavedKnown(), typedKnown()], "leaving, reloading and signing out ask").toEqual([true, true, true]);
    expect(previewed, "the map shows what is saved").toBeNull();
    await page.press(head("w1"));
    expect(values()).toContain("Counted by the city");
    await page.press(page.button("Save"));
    expect(widgets[0].note).toBe("Counted by the city");
    expect([forms(), unsaved("w1"), asks(), unsavedKnown()]).toEqual([0, false, false, false]);
  });

  it("stays while another widget is written", async () => {
    await open([ABOUT, NEWS]);
    await page.press(head("w1"));
    await page.type(field("Counted by hand"), "Counted by the city");
    await page.press(head("w2"));
    expect(values()).toContain("Nothing yet");
    await page.type(field("Nothing yet"), "Open again");
    await page.press(head("w1"));
    expect(values()).toContain("Counted by the city");
    expect([unsaved("w1"), unsaved("w2")]).toEqual([true, true]);
    await page.press(page.button("Save"));
    expect(widgets.map((each) => each.note)).toEqual(["Counted by the city", "Nothing yet"]);
    expect([unsaved("w1"), unsaved("w2"), asks()]).toEqual([false, true, true]);
  });

  it("stays when the card on the map asks for its options, or for another card's", async () => {
    await open([ABOUT, NEWS]);
    await set({ focus: { id: "w1", nonce: 1 } });
    await page.type(field("Counted by hand"), "Counted by the city");
    await set({ focus: { id: "w1", nonce: 2 } });
    expect(values()).toContain("Counted by the city");
    await set({ focus: { id: "w2", nonce: 3 } });
    expect(values()).toContain("Nothing yet");
    await set({ focus: { id: "w1", nonce: 4 } });
    expect(values()).toContain("Counted by the city");
  });

  it("stays while another tab of the panel is open", async () => {
    await open([ABOUT, NEWS]);
    await page.press(head("w1"));
    await page.type(field("Counted by hand"), "Counted by the city");
    await set({ shown: false });
    expect([asks(), unsavedKnown()]).toEqual([true, true]);
    expect(previewed).toBeNull();
    await set({ shown: true });
    expect(values()).toContain("Counted by the city");
  });

  it("goes with Cancel, and with the widget that is deleted here", async () => {
    await open([ABOUT, NEWS]);
    await page.press(head("w1"));
    await page.type(field("Counted by hand"), "Counted by the city");
    await page.press(page.button("Cancel"));
    expect([forms(), unsaved("w1"), asks()]).toEqual([0, false, false]);
    await page.press(head("w1"));
    expect(values()).toContain("Counted by hand");
    await page.type(field("Counted by hand"), "Counted twice");
    await choose("Note menu for About", "Delete note");
    expect([widgets.map(({ id }) => id), forms(), waiting().length, asks()]).toEqual([["w2"], 0, 0, false]);
  });

  it.each([["with its row open", true], ["with its row closed", false]])("comes back with a widget that is deleted %s, once Undo brings that back", async (_, shown) => {
    await open([ABOUT, NEWS]);
    await page.press(head("w1"));
    await page.type(field("Counted by hand"), "Counted twice");
    if (!shown) await page.press(head("w1"));
    await choose("Note menu for About", "Delete note");
    expect([forms(), waiting().length, asks(), unsavedKnown()], "nothing of it is left on the page").toEqual([0, 0, false, false]);
    await set({ widgets: [ABOUT, NEWS] });
    expect([forms(), unsaved("w1"), unsaved("w2"), asks(), unsavedKnown()]).toEqual([0, true, false, true, true]);
    await page.press(head("w1"));
    expect(values()).toContain("Counted twice");
    await page.press(page.button("Save"));
    expect([widgets[0].note, unsaved("w1"), asks()]).toEqual(["Counted twice", false, false]);
  });

  it("leaves a widget that Undo brings back as it was, where nothing was typed in it", async () => {
    await open([ABOUT, NEWS]);
    await page.press(head("w1"));
    await choose("Note menu for About", "Delete note");
    await set({ widgets: [ABOUT, NEWS] });
    expect([forms(), unsaved("w1"), asks()]).toEqual([0, false, false]);
    await page.press(head("w1"));
    await page.type(field("Counted by hand"), "Counted twice");
    await set({ widgets: [NEWS] });
    expect(values(), "and another step that takes it away keeps what is typed since").toContain("Counted twice");
  });

  it("follows what the widget has by now, also while its row is closed", async () => {
    await open([ABOUT]);
    await page.press(head("w1"));
    await page.type(field("About"), "Sources");
    await page.press(head("w1"));
    await set({ widgets: [{ ...ABOUT, note: "Counted by the city" }] });
    await page.press(head("w1"));
    expect(values()).toEqual(["Sources", "", "Counted by the city"]);
  });
});

describe("the other kinds, looked at in an editor", () => {
  const kind = (name: string) => page.press(page.one(`[data-add-type="${name}"]`));
  /** What the editor's own fields hold; the switch under the list is no part of it. */
  const written = () => [...page.one("[data-widget-form]").querySelectorAll("input"), ...page.one("[data-widget-form]").querySelectorAll("textarea")].map((each) => each.value);
  const stops = [aLayer({ id: "stops", name: "Stops" })];

  it("give the text back that was typed, and the one that was saved", async () => {
    await open([ABOUT], stops);
    await page.press(head("w1"));
    await kind("formula");
    await kind("note");
    expect(written()).toEqual(["About", "Counted by hand"]);
    expect([unsaved("w1"), asks()], "only looked").toEqual([false, false]);
    await page.type(field("Counted by hand"), "Counted by the city");
    for (const other of ["histogram", "category", "formula", "note"]) await kind(other);
    expect(written()).toEqual(["About", "Counted by the city"]);
    await page.press(page.button("Save"));
    expect(widgets).toEqual([{ ...ABOUT, note: "Counted by the city" }]);
  });

  it("keep their own text while the row is closed, and saving sends the chosen kind's alone", async () => {
    await open([ABOUT, NEWS], stops);
    await page.press(head("w1"));
    await kind("formula");
    await page.type(page.all("input")[1], "bridges");
    await kind("note");
    expect([unsaved("w1"), asks()], "the unit is typed, and nowhere saved").toEqual([true, true]);
    await page.press(head("w2"));
    await page.press(head("w1"));
    expect(written()).toEqual(["About", "Counted by hand"]);
    await kind("formula");
    expect(written()).toEqual(["About", "bridges", ""]);
    await page.press(page.button("Save"));
    expect(widgets[0]).toMatchObject({ type: "formula", layerId: "stops", agg: "count", unit: "bridges", note: null });
    expect([unsaved("w1"), asks()]).toEqual([false, false]);
  });

  it("count as unsaved for the row, the page and the publish panel alike, and a look does not", async () => {
    await open([ABOUT], stops);
    const counted = () => [unsaved("w1"), asks(), leftOut()];
    await page.press(head("w1"));
    await kind("formula");
    await page.type(page.all("input")[1], "bridges");
    await kind("note");
    expect(counted()).toEqual([true, true, true]);
    await page.press(page.button("Cancel"));
    await page.press(head("w1"));
    await kind("category");
    await kind("note");
    expect(counted()).toEqual([false, false, false]);
    // A setting that is chosen there counts as much as a word.
    await kind("formula");
    await page.type(page.one("[data-widget-form]").querySelectorAll("select").at(-1)!, "compact");
    await kind("note");
    expect(counted()).toEqual([true, true, true]);
  });

  it("are as they were saved after Cancel", async () => {
    await open([ABOUT], stops);
    await page.press(head("w1"));
    await page.type(field("Counted by hand"), "Counted twice");
    await kind("formula");
    await page.type(page.all("input")[1], "bridges");
    await page.press(page.button("Cancel"));
    expect([unsaved("w1"), asks()]).toEqual([false, false]);
    await page.press(head("w1"));
    expect(written()).toEqual(["About", "Counted by hand"]);
    await kind("formula");
    expect(written()).toEqual(["About", "", ""]);
  });

  it("give a new widget's text back too", async () => {
    await open([], stops);
    await page.press(page.one("[data-add-widget-row]"));
    await kind("note");
    await page.type(page.all("textarea")[0], "Counted by hand");
    await kind("formula");
    await page.type(page.all("input")[1], "bridges");
    await kind("note");
    expect(written()).toEqual(["Note", "Counted by hand"]);
    await kind("formula");
    expect(written()).toEqual(["Row count", "bridges", ""]);
  });

  it("choose no layer that is gone from the map by now", async () => {
    await open([ABOUT], [aLayer({ id: "stops", name: "Stops" }), aLayer({ id: "lines", name: "Lines" })]);
    await page.press(head("w1"));
    await kind("formula");
    await page.type(page.all("input")[1], "bridges");
    await kind("note");
    await set({ layers: [aLayer({ id: "lines", name: "Lines" })] });
    await kind("formula");
    await page.press(page.button("Save"));
    expect(widgets[0]).toMatchObject({ type: "formula", layerId: "lines", unit: "bridges" });
  });
});

describe("the name of a widget's row", () => {
  it("says what its mark says, whatever in it is not saved", async () => {
    await open([ABOUT, NEWS]);
    const names = () => ["w1", "w2"].map((id) => head(id).getAttribute("aria-label"));
    expect(names()).toEqual(["About widget", "News widget"]);
    await set({ widgets: [{ ...ABOUT, visible: false }, NEWS], refused: "newer" });
    expect([unsaved("w1"), unsaved("w2"), ...names()]).toEqual([true, false, "About widget, unsaved", "News widget"]);
  });
});

describe("a text that waits for a kind that is not shown, after a refused save", () => {
  const kind = (name: string) => page.press(page.one(`[data-add-type="${name}"]`));
  const stops = [aLayer({ id: "stops", name: "Stops" })];
  /** The note's text is typed, and Number is what the editor shows. */
  async function typedAndLookedOn() {
    await open([ABOUT], stops);
    await page.press(head("w1"));
    await page.type(field("Counted by hand"), "Counted by the city");
    await kind("formula");
  }
  const NOTE_WAITS = ["Widget About", "Typed for Note: “Counted by the city”.", "Counted by the city"];

  it("is offered with its kind, and the shown one's own beside it", async () => {
    await typedAndLookedOn();
    await set({ refused: "newer" });
    expect(offered()).toEqual([["Widget About", "Changed.", undefined], NOTE_WAITS]);
    await kind("note");
    expect(offered()).toEqual([["Note About", "Changed.", "Counted by the city"]]);
  });

  it("is offered too where the other kind was saved over it", async () => {
    await typedAndLookedOn();
    await page.press(page.button("Save"));
    expect([forms(), unsaved("w1"), asks()], "on its way").toEqual([0, false, false]);
    await set({ refused: "newer" });
    expect(offered()).toEqual([["Widget About", "Changed.", undefined], NOTE_WAITS]);
    expect([unsaved("w1"), asks()]).toEqual([true, true]);
  });

  it("is offered for a new widget as well", async () => {
    await open([], stops);
    await page.press(page.one("[data-add-widget-row]"));
    await kind("note");
    await page.type(page.all("textarea")[0], "Counted by the city");
    await kind("formula");
    await page.press(page.button("Add widget"));
    await set({ refused: "newer" });
    expect(offered()).toEqual([["Widget Row count", "Added.", undefined], ["Widget Row count", "Typed for Note: “Counted by the city”.", "Counted by the city"]]);
  });

  it("is in the editor again where the save failed and can be sent once more", async () => {
    await typedAndLookedOn();
    await page.press(page.button("Save"));
    await set({ refused: "failed" });
    await page.press(head("w1"));
    await kind("note");
    expect(values()).toContain("Counted by the city");
  });

  it("goes with the save once that is stored, whatever is refused later", async () => {
    await typedAndLookedOn();
    await page.press(page.button("Save"));
    await set({ stored: widgets });
    await set({ widgets: [{ ...widgets[0], visible: false }], refused: "newer" });
    expect(offered()).toEqual([["Widget About", "Hidden.", undefined]]);
  });

  it("goes with the change where somebody takes that back", async () => {
    await typedAndLookedOn();
    await page.press(page.button("Save"));
    await set({ refused: "failed" });
    await set({ widgets: [ABOUT], refused: null });
    expect([unsaved("w1"), asks()]).toEqual([false, false]);
    await page.press(head("w1"));
    expect(values()).toContain("Counted by hand");
    await set({ refused: "newer" });
    expect(offered()).toEqual([]);
  });
});

describe("a widget that is not on the map", () => {
  const write = async (text: string) => {
    await page.press(page.one("[data-add-widget-row]"));
    await page.press(page.one('[data-add-type="note"]'));
    await page.type(page.all("textarea")[0], text);
  };

  it("waits in a row of its own while another one is written, and is added from there", async () => {
    await open([ABOUT]);
    await write("Counted twice");
    expect([asks(), unsavedKnown()]).toEqual([true, true]);
    await page.press(head("w1"));
    expect(waiting().map((row) => row.textContent)).toEqual([expect.stringContaining("Unsaved")]);
    expect(asks()).toBe(true);
    await page.press(waiting()[0]);
    expect(values()).toContain("Counted twice");
    expect(waiting()).toEqual([]);
    await page.press(page.button("Add note"));
    expect(widgets.map((each) => each.note)).toEqual(["Counted by hand", "Counted twice"]);
    expect([waiting().length, asks(), unsavedKnown()]).toEqual([0, false, false]);
  });

  it("leaves nothing behind when nothing was chosen for it", async () => {
    await open([ABOUT]);
    await page.press(page.one("[data-add-widget-row]"));
    await page.press(head("w1"));
    expect([waiting().length, asks()]).toEqual([0, false]);
  });

  it("is what is left of one that an Undo took away, with what was typed in it since", async () => {
    await open([ABOUT, NEWS]);
    await page.press(head("w2"));
    await page.type(field("Nothing yet"), "Open again");
    await set({ widgets: [ABOUT] });
    expect(previewed, "its card leaves the map").toBeNull();
    expect(values()).toContain("Open again");
    expect([asks(), unsavedKnown()]).toEqual([true, true]);
    await page.press(page.button("Add note"));
    expect(widgets.map((each) => each.note)).toEqual(["Counted by hand", "Open again"]);
    expect(widgets[1].id).not.toBe("w2");
    expect([forms(), asks()]).toEqual([0, false]);
  });

  it("is the widget again when a Redo brings that one back", async () => {
    await open([ABOUT, NEWS]);
    await page.press(head("w2"));
    await page.type(field("Nothing yet"), "Open again");
    await set({ widgets: [ABOUT] });
    await set({ widgets: [ABOUT, NEWS] });
    expect([forms(), waiting().length, unsaved("w2")]).toEqual([1, 0, true]);
    await page.press(page.button("Save"));
    expect(widgets.map((each) => [each.id, each.note])).toEqual([["w1", "Counted by hand"], ["w2", "Open again"]]);
  });

  it("asks for a layer and a column again where its layer went with it", async () => {
    const count: MapWidget = { ...note("w3", "Riders", ""), type: "formula", layerId: "stops", field: "riders", agg: "sum", note: null };
    await open([count], [aLayer({ id: "stops", name: "Stops" }), aLayer({ id: "lines", name: "Lines" })]);
    await page.press(head("w3"));
    await page.type(field("Riders"), "Riders a day");
    await set({ widgets: [], layers: [aLayer({ id: "lines", name: "Lines" })] });
    expect(values()).toContain("Riders a day");
    expect(page.button("Add widget").disabled, "no column yet").toBe(true);
  });
});

describe("a new widget, while the map has all it can have", () => {
  const WHY = "This map has 12 widgets, and no more fit. Delete one to add this one.";
  const full = Array.from({ length: MAX_WIDGETS }, (_, i) => note(`f${i}`, `Card ${i + 1}`, `Text ${i + 1}`));
  const add = () => page.button("Add note") as unknown as { disabled: boolean };

  /** Written while there was room; the last place goes to somebody else. */
  async function written() {
    await open(full.slice(1));
    await page.press(page.one("[data-add-widget-row]"));
    await page.press(page.button("Note"));
    await page.type(page.one("textarea"), "Counted by hand");
    await page.type(page.all("input")[0], "About");
    expect([add().disabled, page.main.textContent.includes(WHY)]).toEqual([false, false]);
    await set({ widgets: full });
  }

  it("is not added, says why, and keeps its text", async () => {
    await written();
    expect([add().disabled, page.main.textContent.includes(WHY)]).toEqual([true, true]);
    await page.press(page.button("Add note"));
    expect(widgets).toHaveLength(MAX_WIDGETS);
    expect(values()).toEqual(expect.arrayContaining(["Counted by hand", "About"]));
    expect(asks(), "the text is still nobody's but the page's").toBe(true);
  });

  it("says so in its row too, while its editor is closed, and can be added once there is room", async () => {
    await written();
    await page.press(head("f3"));
    expect(waiting().map((row) => row.textContent)).toEqual([expect.stringMatching(/^About.*Note, no room: the map has 12 widgets$/)]);
    await set({ widgets: full.slice(1) });
    expect(waiting()[0].textContent).toMatch(/Note, not on the map yet$/);
    await page.press(waiting()[0]);
    expect([add().disabled, page.main.textContent.includes(WHY)]).toEqual([false, false]);
    await page.press(page.button("Add note"));
    expect(widgets.at(-1)).toMatchObject({ title: "About", note: "Counted by hand" });
    expect(widgets).toHaveLength(MAX_WIDGETS);
  });

  it("leaves the twelve that are there to be changed", async () => {
    await open(full);
    await page.press(head("f3"));
    await page.type(field("Text 4"), "Another text");
    expect(page.main.textContent).not.toContain(WHY);
    await page.press(page.button("Save"));
    expect(widgets[3].note).toBe("Another text");
  });
});
