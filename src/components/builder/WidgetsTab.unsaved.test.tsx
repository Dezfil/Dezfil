import type { ReactNode } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { MapWithLayers } from "@/lib/metadata/maps";
import { mountForm } from "../testing/field-host";
import { unsavedKnown } from "../unsaved-note";
import { WidgetsTab } from "./WidgetsTab";

/** A page that breaks may not call a widget safe whose editor was still open. */
vi.mock("../widgets/SortableCards", () => ({
  SortableCards: ({ ids, render }: { ids: string[]; render: (id: string, floating: boolean) => ReactNode }) => ids.map((id) => <div key={id}>{render(id, false)}</div>),
}));

const note = { id: "w1", type: "note", layerId: null, title: "About", field: null, agg: "count", aggField: null, unit: null, note: "Counted by hand", visible: true };
const map = { id: "m", name: "Collisions", layers: [], widgets: [note], widgetsPublished: true } as unknown as MapWithLayers;

let form: ReturnType<typeof mountForm>;
beforeEach(() => { form = mountForm(); });
afterEach(() => form.unmount());

it("tells the page that a widget is being written, for as long as its editor is open", async () => {
  const tab = (focus: { id: string; nonce: number } | null) => <WidgetsTab map={map} focus={focus} onChange={() => {}} onPublishedToggle={() => {}} />;
  await form.render(tab(null));
  expect(unsavedKnown()).toBe(false);
  await form.render(tab({ id: "w1", nonce: 1 }));
  expect(unsavedKnown()).toBe(true);
  await form.press(form.button("Cancel"));
  expect(unsavedKnown()).toBe(false);
});
