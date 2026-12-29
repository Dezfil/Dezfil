import { readDocumentRevision as readEditRevision } from "@/lib/metadata/revisions";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Database } from "better-sqlite3";
import * as metadata from "./metadata/db";
import { testAccountScope } from "./test-support/accounts";
import { createMap, updateMap } from "./map-service";
import { mapHistory, undoChange, redoChange } from "./map-history";
import { readDocumentRevision } from "./metadata/revisions";
import { undoSteps, redoSteps } from "./metadata/history";
let db: Database;
beforeEach(() => { db = metadata.open(":memory:"); vi.spyOn(metadata, "metadataDb").mockReturnValue(db); });
afterEach(() => { vi.restoreAllMocks(); db.close(); });
function fixture() {
  const owner = testAccountScope(db), editor = testAccountScope(db, "editor"), viewer = testAccountScope(db, "viewer");
  const map = createMap(owner, "Map");
  db.prepare("INSERT INTO projects (id,name,owner_id,created_at,updated_at) VALUES ('p','P',?,'t','t')").run(owner.accountId);
  db.exec("INSERT INTO project_people VALUES ('p','editor','editor','t'), ('p','viewer','viewer','t')");
  db.prepare("UPDATE maps SET project_id = 'p' WHERE id = ?").run(map.id);
  return { owner, editor, viewer, map };
}
it("never coalesces or groups two actors, even with an identical group value", async () => {
  const { owner, editor, map } = fixture();
  updateMap(owner, map.id, { name: "One" }, { expectedRevision: readEditRevision({ kind: "map", id: map.id })?.editRevision, groupId: "same" });
  updateMap(editor, map.id, { name: "Two" }, { expectedRevision: readEditRevision({ kind: "map", id: map.id })?.editRevision, groupId: "same" });
  updateMap(owner, map.id, { name: "Three" }, { expectedRevision: readEditRevision({ kind: "map", id: map.id })?.editRevision, groupId: "same" });
  expect(db.prepare("SELECT author_id FROM map_history ORDER BY seq").all()).toEqual([
    { author_id: owner.accountId }, { author_id: editor.accountId }, { author_id: owner.accountId },
  ]);
  expect(undoSteps(map.id)).toHaveLength(1);
  await undoChange(editor, map.id, { expectedRevision: readEditRevision({ kind: "map", id: map.id })?.editRevision });
  expect(undoSteps(map.id)).toHaveLength(1);
  expect(redoSteps(map.id)).toHaveLength(1);
  const revision = readDocumentRevision({ kind: "map", id: map.id })!;
  expect(revision.lastChangedBy).toBe(editor.accountId);
  expect(redoSteps(map.id)[0]).toMatchObject({ authorId: owner.accountId });
  await redoChange(editor, map.id, { expectedRevision: readEditRevision({ kind: "map", id: map.id })?.editRevision });
  expect(readDocumentRevision({ kind: "map", id: map.id })!.editRevision!).not.toBe(revision.editRevision);
});
it("exposes original actors and whole-group replay eligibility to reached readers", async () => {
  const { owner, editor, viewer, map } = fixture();
  updateMap(owner, map.id, { name: "Renamed" }, { expectedRevision: readEditRevision({ kind: "map", id: map.id })?.editRevision, groupId: "one" });
  updateMap(owner, map.id, { widgetsPublished: false }, { expectedRevision: readEditRevision({ kind: "map", id: map.id })?.editRevision, groupId: "one" });
  const history = await mapHistory(editor, map.id);
  expect(history).toMatchObject({ canUndo: true, undoTarget: { eligible: false, reason: expect.any(String), steps: [
    { author: { name: owner.accountId, sqlName: expect.any(String) } },
    { author: { name: owner.accountId, sqlName: expect.any(String) } },
  ] }, redoTarget: null });
  expect((await mapHistory(owner, map.id))).toMatchObject({ undoTarget: { eligible: true, reason: null } });
  expect((await mapHistory(viewer, map.id))).toMatchObject({ undoTarget: { eligible: false } });
  const before = db.prepare("SELECT * FROM maps").all();
  await expect(undoChange(editor, map.id, { expectedRevision: readEditRevision({ kind: "map", id: map.id })?.editRevision })).rejects.toThrow();
  expect(db.prepare("SELECT * FROM maps").all()).toEqual(before);
});
it("names what every step changed: by its name now, and a removed layer by the one it had", async () => {
  const { owner, editor, map } = fixture();
  const { createLayer } = await import("./layer-creation");
  const { removeLayer } = await import("./layer-removal");
  const { updateLayer } = await import("./layer-service");
  const basis = () => ({ expectedRevision: readEditRevision({ kind: "map", id: map.id })?.editRevision });
  const named = async (direction: "undoTarget" | "redoTarget") =>
    (await mapHistory(editor, map.id))[direction]?.steps.map(step => [step.op, step.scope, step.name]);
  const layer = await createLayer(owner, map.id, { name: "Hotspots", sql: "SELECT ST_Point(1, 2) AS geom" }, basis());
  expect(await named("undoTarget")).toEqual([["add", "layer", "Hotspots"]]);
  await updateLayer(owner, layer.id, { name: "Hotspots 2025" }, basis());
  expect(await named("undoTarget")).toEqual([["update", "layer", "Hotspots 2025"]]);
  updateMap(owner, map.id, { name: "Renamed", legendOrder: [layer.id] }, basis());
  expect(await named("undoTarget")).toEqual([["update", "map", "Renamed"]]);
  // The removal takes the layer's place in the legend with it, one gesture.
  await removeLayer(editor, layer.id, basis());
  expect(await named("undoTarget")).toEqual([["delete", "layer", "Hotspots 2025"], ["update", "map", "Renamed"]]);
  await undoChange(owner, map.id, basis());
  expect(await named("redoTarget")).toEqual([["update", "map", "Renamed"], ["delete", "layer", "Hotspots 2025"]]);
  // Back before the layer was added: what Redo would add is named by its row.
  for (let i = 0; i < 3; i++) await undoChange(owner, map.id, basis());
  expect(await named("redoTarget")).toEqual([["add", "layer", "Hotspots"]]);
  expect((await mapHistory(editor, map.id)).undoTarget).toBeNull();
});
it("calls a layer that is off the map by its last name, and tells the map's own change from its part in the layer's", async () => {
  const { owner, map } = fixture();
  const { createLayer } = await import("./layer-creation");
  const { removeLayer } = await import("./layer-removal");
  const { updateLayer } = await import("./layer-service");
  const basis = (groupId?: string) => ({ expectedRevision: readEditRevision({ kind: "map", id: map.id })?.editRevision, groupId });
  const told = async (direction: "undoTarget" | "redoTarget") =>
    (await mapHistory(owner, map.id))[direction]?.steps.map(step => [step.op, step.name, step.follows ?? false]);
  const sql = "SELECT ST_Point(1, 2) AS geom";
  // Added and renamed in one gesture, and undone: Redo knows its last name.
  const layer = await createLayer(owner, map.id, { name: "Untitled layer", sql }, basis("a"));
  await updateLayer(owner, layer.id, { name: "Hotspots" }, basis("a"));
  await undoChange(owner, map.id, basis());
  expect(await told("redoTarget")).toEqual([["add", "Hotspots", false], ["update", "Hotspots", false]]);
  await redoChange(owner, map.id, basis());
  // With an order of its own, the legend takes a new layer in; a new name for the map is no part of that.
  updateMap(owner, map.id, { legendOrder: [layer.id] }, basis("b"));
  await createLayer(owner, map.id, { name: "Lane gaps", sql }, basis("c"));
  expect(await told("undoTarget")).toEqual([["update", "Map", true], ["add", "Lane gaps", false]]);
  updateMap(owner, map.id, { name: "Cycling" }, basis("c"));
  expect(await told("undoTarget")).toEqual([["update", "Cycling", false], ["update", "Cycling", true], ["add", "Lane gaps", false]]);
  // A widget goes with its layer. A note written in the same gesture does not,
  // not even where the two changes of the widgets are recorded as one.
  const widget = { id: "w1", type: "formula", title: "How many", layerId: layer.id, field: null, agg: "count", aggField: null, unit: null, note: null, format: null, visible: true };
  const note = { ...widget, id: "w2", type: "note", title: "Note", layerId: null, note: "Counted by hand" };
  updateMap(owner, map.id, { widgets: [widget] }, basis("d"));
  await removeLayer(owner, layer.id, basis("e"));
  expect(await told("undoTarget")).toEqual([["delete", "Hotspots", false], ["update", "Cycling", true], ["update", "Cycling", true]]);
  await undoChange(owner, map.id, basis());
  updateMap(owner, map.id, { widgets: [widget, note] }, basis("f"));
  await removeLayer(owner, layer.id, basis("f"));
  expect(await told("undoTarget")).toEqual([["delete", "Hotspots", false], ["update", "Cycling", true], ["update", "Cycling", false]]);
});
it("keeps unknown historical authors and reports SQL admission failure before replay", async () => {
  const { owner, editor, map } = fixture();
  const { createLayer } = await import("./layer-creation");
  const { recordStep } = await import("./metadata/history");
  const layer = await createLayer(owner, map.id, { name: "Layer", sql: "SELECT ST_Point(1, 2) AS geom" }, { expectedRevision: readEditRevision({ kind: "map", id: map.id })?.editRevision });
  recordStep({ mapId: map.id, targetId: layer.id, scope: "layer", op: "update",
    before: { sql: "SELECT * FROM unreachable_dataset" }, after: { sql: layer.sql } }, db);
  expect(await mapHistory(editor, map.id)).toMatchObject({ undoTarget: {
    eligible: false, reason: expect.stringContaining("unreachable_dataset"), steps: [{ author: null }],
  } });
  expect(await mapHistory(owner, map.id)).toMatchObject({ undoTarget: { eligible: true } });
});
