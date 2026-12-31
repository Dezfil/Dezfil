import { expect, it } from "vitest";
import type { Layer, MapWithLayers } from "@/lib/metadata/maps";
import type { DocumentSequence } from "../document-sequence";
import { settingIntent } from "./setting-intent";
import { BuilderDrafts } from "./builder-drafts";

it("retires a nested correction while preserving sibling intent over the returned values", () => {
  const layer = { id: "a", style: { opacity: 1, fill: "red" } } as unknown as Layer;
  const map = { layers: [layer] } as MapWithLayers;
  const drafts = new BuilderDrafts();
  drafts.layer("a", settingIntent(layer, { style: { opacity: 0.5, fill: "yellow" } }));
  const shown = drafts.apply(map).layers[0];
  const correction = drafts.layer("a", settingIntent(shown, { style: { opacity: 0.5, fill: "blue" } }));
  drafts.accepted(correction, map);
  const returned = { ...map, layers: [{ ...layer, style: { ...layer.style, fill: "navy" } }] } as unknown as MapWithLayers;
  expect(drafts.apply(returned).layers[0].style).toEqual({ opacity: 0.5, fill: "navy" });
  expect(drafts.hasLayer("a")).toBe(true);
  const reset = drafts.layer("a", current => ({ style: { ...current.style, opacity: 1 } }));
  drafts.accepted(reset, returned);
  expect(drafts.hasLayer("a")).toBe(false);
  expect(drafts.apply(returned)).toEqual(returned);
});

it("retires the corrected widget whole, preserving other widgets and newer drafts", () => {
  const widgets = [{ id: "a", title: "A", visible: true }, { id: "b", title: "B", visible: true }];
  const map = { layers: [], widgets, name: "original" } as unknown as MapWithLayers;
  const drafts = new BuilderDrafts();
  const failed = [{ ...widgets[0], title: "unsaved A", visible: false }, { ...widgets[1], title: "unsaved B" }];
  drafts.map(settingIntent(map, { widgets: failed }));
  const corrected = [{ ...failed[0], title: "corrected A" }, failed[1]];
  const ticket = drafts.map(settingIntent(drafts.apply(map), { widgets: corrected }));
  drafts.map(settingIntent(map, { name: "newer name" }));
  drafts.accepted(ticket, map);
  const returned = { ...map, widgets: [{ ...widgets[1] }, { ...widgets[0], title: "accepted A" }, { id: "c", title: "C", visible: true }] } as unknown as MapWithLayers;
  expect(drafts.apply(returned)).toMatchObject({ name: "newer name", widgets: [
    { id: "b", title: "unsaved B", visible: true },
    { id: "a", title: "accepted A", visible: true },
    { id: "c", title: "C", visible: true },
  ] });
});

it("tells the map as it was sent last: with what is on its way, and without what was refused", async () => {
  const layer = { id: "a", legendTitle: "Start", name: "Ports" } as unknown as Layer;
  const map = { layers: [layer], name: "Berlin" } as unknown as MapWithLayers;
  const editor = { stale: false };
  const drafts = new BuilderDrafts(editor as DocumentSequence);
  const titles = () => { const sent = drafts.sent(map)!; return [sent.name, sent.layers[0].legendTitle, sent.layers[0].name]; };
  expect(drafts.sent(map)).toBe(map);
  const title = drafts.layer("a", settingIntent(layer, { legendTitle: "Alpha" }));
  drafts.map(settingIntent(map, { name: "Bonn" }));
  expect(titles()).toEqual(["Bonn", "Alpha", "Ports"]);
  expect(drafts.sent(map), "asked twice, it is the same map").toBe(drafts.sent(map));
  // Refused, it stands on the page and was not sent any more.
  let answer!: () => void;
  drafts.keep(title, map, { reason: null, again: () => new Promise<void>((resolve) => { answer = resolve; }) });
  expect([titles(), drafts.apply(map).layers[0].legendTitle]).toEqual([["Bonn", "Start", "Ports"], "Alpha"]);
  drafts.layer("a", settingIntent(layer, { name: "Quays" }));
  expect(titles()).toEqual(["Bonn", "Start", "Quays"]);
  // Tried once more, it is on its way again.
  const again = drafts.again("layer:a");
  expect(titles()).toEqual(["Bonn", "Alpha", "Quays"]);
  answer(); await again;
  expect(titles()).toEqual(["Bonn", "Start", "Quays"]);
  // A page that has stopped sends nothing.
  editor.stale = true;
  expect(drafts.sent(map)).toBe(map);
});
