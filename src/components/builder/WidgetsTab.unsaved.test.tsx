import type { ReactNode } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { MapWithLayers } from "@/lib/metadata/maps";
import type { MapWidget } from "@/lib/widgets";
import { mountForm } from "../testing/field-host";
import { unsavedKnown } from "../unsaved-note";
import { WidgetsTabHost as WidgetsTab } from "../testing/widgets-tab";

/** A page that breaks may not call a widget safe whose editor was still open. */
vi.mock("../widgets/SortableCards", () => ({
  SortableCards: ({ ids, render }: { ids: string[]; render: (id: string, floating: boolean) => ReactNode }) => ids.map((id) => <div key={id}>{render(id, false)}</div>),
}));

const note = { id: "w1", type: "note", layerId: null, title: "About", field: null, agg: "count", aggField: null, unit: null, note: "Counted by hand", visible: true };
const map = { id: "m", name: "Collisions", layers: [], widgets: [note], widgetsPublished: true } as unknown as MapWithLayers;

let form: ReturnType<typeof mountForm>;
/** What the map shows of the open editor. */
let previewed: MapWidget | null = null;
beforeEach(() => { form = mountForm(); });
afterEach(() => form.unmount());

const tab = (focus: { id: string; nonce: number } | null, on = map, onChange: (widgets: MapWidget[]) => void = () => {}) =>
  <WidgetsTab map={on} focus={focus} onChange={onChange} onPreview={(widget) => { previewed = widget; }} onPublishedToggle={() => {}} />;
const field = (value: string) => [...form.all("input"), ...form.all("textarea")].find((each) => each.value === value)!;
const withNote = (over: Partial<MapWidget>) => ({ ...map, widgets: [{ ...note, ...over }] }) as unknown as MapWithLayers;

it("tells the page that a widget is being written once something in its editor differs", async () => {
  await form.render(tab(null));
  expect(unsavedKnown()).toBe(false);
  await form.render(tab({ id: "w1", nonce: 1 }));
  expect(unsavedKnown(), "only opened").toBe(false);
  await form.type(field("About"), "About this map");
  expect(unsavedKnown(), "typed").toBe(true);
  await form.type(field("About this map"), "About");
  expect(unsavedKnown(), "typed back").toBe(false);
  await form.type(field("About"), "Sources");
  await form.press(form.button("Cancel"));
  expect(unsavedKnown(), "cancelled").toBe(false);
});

it("tells it of a new widget from the first choice on", async () => {
  await form.render(tab(null));
  await form.press(form.one("[data-add-widget-row]"));
  expect(unsavedKnown()).toBe(false);
  await form.press(form.one('[data-add-type="note"]'));
  expect(unsavedKnown()).toBe(true);
});

it("saves on the widget as it is by now, not on the one the editor was opened on", async () => {
  let sent: MapWidget[] = [];
  const saved = (widgets: MapWidget[]) => { sent = widgets; };
  await form.render(tab({ id: "w1", nonce: 1 }, map, saved));
  await form.type(field("About"), "Sources");
  // The assistant, an undo or another tab wrote the text anew meanwhile.
  await form.render(tab({ id: "w1", nonce: 1 }, withNote({ note: "Counted by the city" }), saved));
  expect(field("Counted by the city"), "the editor shows what Save will write").toBeDefined();
  await form.press(form.button("Save"));
  expect(sent).toMatchObject([{ id: "w1", title: "Sources", note: "Counted by the city" }]);
});

it("shows a newer widget in an editor nobody typed in, and closes with a widget that is gone", async () => {
  await form.render(tab({ id: "w1", nonce: 1 }));
  await form.render(tab({ id: "w1", nonce: 1 }, withNote({ title: "Sources" })));
  expect(field("Sources")).toBeDefined();
  expect(unsavedKnown()).toBe(false);
  await form.render(tab({ id: "w1", nonce: 1 }, { ...map, widgets: [] }));
  await form.render(tab({ id: "w1", nonce: 1 }));
  expect(form.all("[data-widget-form]")).toEqual([]);
});

it("counts what is typed as unsaved also while its widget is not there", async () => {
  await form.render(tab({ id: "w1", nonce: 1 }));
  await form.type(field("About"), "Sources");
  await form.render(tab({ id: "w1", nonce: 1 }, { ...map, widgets: [] }));
  expect(unsavedKnown()).toBe(true);
  // A redo brings the widget back, and what was typed with it.
  await form.render(tab({ id: "w1", nonce: 1 }));
  expect(field("Sources")).toBeDefined();
  expect(unsavedKnown()).toBe(true);
});

it("previews no widget that is gone, and the typed one again once a redo brings it back", async () => {
  await form.render(tab({ id: "w1", nonce: 1 }));
  await form.type(field("About"), "Sources");
  expect(previewed).toMatchObject({ id: "w1", title: "Sources" });
  await form.render(tab({ id: "w1", nonce: 1 }, { ...map, widgets: [] }));
  expect(previewed).toBeNull();
  await form.render(tab({ id: "w1", nonce: 1 }));
  expect(previewed).toMatchObject({ id: "w1", title: "Sources" });
});

it("previews a new widget, which is in no list yet", async () => {
  await form.render(tab(null));
  await form.press(form.one("[data-add-widget-row]"));
  await form.press(form.one('[data-add-type="note"]'));
  await form.type(form.all("textarea")[0], "Counted twice");
  expect(previewed).toMatchObject({ type: "note", note: "Counted twice" });
});
