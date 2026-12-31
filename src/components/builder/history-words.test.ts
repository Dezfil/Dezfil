import { describe, expect, it } from "vitest";
import type { AccountActor } from "@/lib/account-actor";
import type { HistoryTarget } from "@/lib/history-targets";
import { DocumentSequence } from "../document-sequence";
import { awaitingHistory, historyControl, historyOff, type HistoryOff, type SharedHistory } from "./shared-history";

/** The hints on Undo and Redo, as Lena Vogel reads them. */
const ME = "lena_vogel";
const LENA: AccountActor = { name: "Lena Vogel", sqlName: "lena_vogel" };
const JONAS: AccountActor = { name: "Jonas Weber", sqlName: "jonas_weber" };
const GONE: AccountActor = { deleted: true };
type Step = HistoryTarget["steps"][number];

const layer = (name: string, op: Step["op"] = "update"): Partial<Step> => ({ scope: "layer", targetId: `id-of-${name}`, name, op });
const map: Partial<Step> = { scope: "map", targetId: "m", name: "Collisions through the year", op: "update" };
const shape = (op: Step["op"]): Partial<Step> => ({ scope: "shape", targetId: "sketch_1", featureId: "f1", name: "Sketch", op });
/** The map's part in adding or removing a layer. */
const follows: Partial<Step> = { ...map, follows: true };
function target(author: AccountActor | null, steps: Partial<Step>[], reason: string | null = null): HistoryTarget {
  return { eligible: reason === null, reason,
    steps: steps.map((step, index) => ({ id: `s${index}`, createdAt: "2026-01-01T00:00:00.000Z", author, ...step } as Step)) };
}
const history = (undo: HistoryTarget | null, over: Partial<SharedHistory> = {}): SharedHistory =>
  ({ canUndo: !!undo, canRedo: !!undo, undoTarget: undo, redoTarget: undo, ...over });
const says = (undo: HistoryTarget | null, options: Parameters<typeof historyControl>[2] = {}) =>
  (["undo", "redo"] as const).map((direction) => historyControl(history(undo), direction, { me: ME, ...options }).action);

describe("the hint of a step that can be taken", () => {
  it.each<[string, AccountActor | null, Partial<Step>[], string]>([
    ["Jonas changed a layer", JONAS, [layer("Collisions")], "Jonas’s change to Collisions"],
    ["Jonas added one", JONAS, [layer("Lane gaps", "add")], "Jonas adding Lane gaps"],
    ["Jonas removed one", JONAS, [layer("Hotspots", "delete")], "Jonas removing Hotspots"],
    ["one's own change", LENA, [layer("Collisions")], "your change to Collisions"],
    ["one's own new layer", LENA, [layer("Lane gaps", "add")], "adding Lane gaps"],
    ["one's own removal", LENA, [layer("Hotspots", "delete")], "removing Hotspots"],
    ["the map itself", JONAS, [map], "Jonas’s change to this map"],
    ["one's own change to the map", LENA, [map], "your change to this map"],
    ["two layers", JONAS, [layer("Collisions"), layer("Hotspots")], "Jonas’s changes to Collisions and Hotspots"],
    ["one's own two layers", LENA, [layer("Collisions"), layer("Hotspots")], "your changes to Collisions and Hotspots"],
    ["a layer and the map", JONAS, [map, layer("Collisions")], "Jonas’s changes to Collisions and this map"],
    ["three layers", JONAS, [layer("Collisions"), layer("Hotspots"), layer("Lane gaps")], "Jonas’s changes to 3 layers"],
    ["two layers and the map", JONAS, [layer("Collisions"), map, layer("Hotspots")], "Jonas’s changes to 2 layers and this map"],
    ["one layer changed twice", JONAS, [layer("Collisions"), layer("Collisions")], "Jonas’s change to Collisions"],
    ["two layers removed together", JONAS, [layer("Collisions", "delete"), layer("Hotspots", "delete")], "Jonas’s changes to Collisions and Hotspots"],
    ["a layer added and then styled", LENA, [layer("Lane gaps"), layer("Lane gaps", "add")], "adding Lane gaps"],
    ["a layer removed with its widgets", JONAS, [layer("Hotspots", "delete"), follows, follows], "Jonas removing Hotspots"],
    ["a layer added and the map renamed", JONAS, [map, layer("Lane gaps", "add")], "Jonas’s changes to Lane gaps and this map"],
    ["the same with the layer's place in the legend", JONAS, [map, follows, layer("Lane gaps", "add")], "Jonas’s changes to Lane gaps and this map"],
    ["two layers removed with their widgets", LENA, [layer("Hotspots", "delete"), follows, layer("Collisions", "delete")], "your changes to Hotspots and Collisions"],
    ["a deleted account's change", GONE, [layer("Collisions")], "a change to Collisions by a deleted account"],
    ["a deleted account's changes", GONE, [layer("Collisions"), map], "changes to Collisions and this map by a deleted account"],
    ["a deleted account's new layer", GONE, [layer("Lane gaps", "add")], "a deleted account adding Lane gaps"],
    ["nobody known", null, [layer("Collisions")], "a change to Collisions"],
    ["nobody known, twice", null, [layer("Collisions"), layer("Hotspots")], "changes to Collisions and Hotspots"],
    ["nobody known, a removal", null, [layer("Hotspots", "delete")], "removing Hotspots"],
    ["one's own shape", LENA, [shape("add")], "drawing a shape in Sketch"],
    ["one's own shape deleted", LENA, [shape("delete")], "deleting a shape in Sketch"],
    ["one's own shape changed", LENA, [shape("update")], "moving a corner in Sketch"],
    ["Jonas drew a shape", JONAS, [shape("add")], "Jonas drawing a shape in Sketch"],
  ])("%s", (_case, author, steps, words) => {
    expect(says(target(author, steps))).toEqual([`Undo ${words}`, `Redo ${words}`]);
  });

  it("tells one's own by the account, never by the name", () => {
    const namesake: AccountActor = { name: "Lena Vogel", sqlName: "lena_vogel_2" };
    expect(says(target(namesake, [layer("Collisions")]))[0]).toBe("Undo Lena’s change to Collisions");
    expect(says(target(LENA, [layer("Collisions")]), { me: null })[0]).toBe("Undo Lena’s change to Collisions");
  });

  it("works, and offers the shortcut", () => {
    expect(historyControl(history(target(JONAS, [map])), "undo", { me: ME })).toMatchObject({ disabled: false, offered: true });
  });
});

describe("the hint while Undo is off", () => {
  const known = target(JONAS, [layer("Collisions")]);
  it.each<[HistoryOff, string]>([
    [{ kind: "stale", saver: "Jonas" }, "is off until you reload: Jonas saved a newer version."],
    [{ kind: "stale", saver: null }, "is off until you reload: a newer version was saved."],
    [{ kind: "stale-own" }, "is off until you reload: you saved a newer version somewhere else."],
    [{ kind: "ended", said: "You can no longer edit this map" }, "is off: you can no longer edit this map."],
    [{ kind: "ended", said: "This map is no longer available" }, "is off: this map is no longer available."],
    [{ kind: "missing", said: "The layer “Hotspots” was removed" }, "is off until you reload: the layer “Hotspots” was removed."],
    [{ kind: "missing", said: "Jonas removed the layer “Hotspots”" }, "is off until you reload: Jonas removed the layer “Hotspots”."],
    [{ kind: "missing", said: "Something your change needs is no longer available" }, "is off until you reload: something your change needs is no longer available."],
  ])("says why before anything else: %j", (off, words) => {
    expect(says(known, { off })).toEqual([`Undo ${words}`, `Redo ${words}`]);
    expect(historyControl(history(known), "undo", { me: ME, off })).toMatchObject({ disabled: true, offered: false });
  });

  it("says that a step cannot be taken, and the server's reason after it", () => {
    const blocked = target(LENA, [layer("Neighbourhoods", "delete")], 'The dataset "berlin_localities" is not available to you.');
    expect(says(blocked, { me: "jonas_weber" })).toEqual([
      "Can’t undo Lena removing Neighbourhoods: the dataset “berlin_localities” is not available to you.",
      "Can’t redo Lena removing Neighbourhoods: the dataset “berlin_localities” is not available to you.",
    ]);
    expect(historyControl(history(blocked), "undo")).toMatchObject({ disabled: true, offered: false });
    // A reason that begins with a name keeps it.
    expect(says(target(JONAS, [map], "Only Lena can change how this map is published."), { me: "jonas_weber" })[0])
      .toBe("Can’t undo your change to this map: only Lena can change how this map is published.");
    expect(says(target(JONAS, [map], "Ilse’s account is deactivated, so nobody can change this map."))[0])
      .toBe("Can’t undo Jonas’s change to this map: Ilse’s account is deactivated, so nobody can change this map.");
  });

  it("says when there is nothing to take, and nothing of the sort before it is read", () => {
    expect(says(null)).toEqual(["Nothing to undo", "Nothing to redo"]);
    expect(historyControl(history(null), "undo")).toMatchObject({ disabled: true, offered: false });
    expect(historyControl({ canUndo: false, canRedo: false }, "undo")).toMatchObject({ action: "Undo", disabled: true });
  });

  it("keeps its words and its shortcut while a save is on its way and until the new history is read", () => {
    const before = historyControl(history(known), "undo", { me: ME });
    expect(historyControl(history(known), "undo", { me: ME, saving: true })).toEqual({ ...before, disabled: true });
    expect(historyControl(awaitingHistory(history(known)), "undo", { me: ME })).toEqual({ ...before, disabled: true });
  });

  it("says whose a shape is that somebody else drew", () => {
    expect(says(target(JONAS, [shape("add")], "Only Jonas can change these shapes."))[0])
      .toBe("Can’t undo Jonas drawing a shape in Sketch: only Jonas can change these shapes.");
  });

  it("reads the reason from the page's sequence of writes, with nobody named", () => {
    const sequence = new DocumentSequence("m");
    expect(historyOff(sequence)).toBeNull();
    expect(historyOff(undefined)).toBeNull();
    sequence.halt();
    expect(historyOff(sequence)).toEqual({ kind: "stale", saver: null });
    expect(historyOff(sequence, { kind: "other", name: "Jonas" })).toEqual({ kind: "stale", saver: "Jonas" });
    expect(historyOff(sequence, { kind: "reader" })).toEqual({ kind: "stale-own" });
    expect(historyOff(sequence, { kind: "unknown" })).toEqual({ kind: "stale", saver: null });
    sequence.halt({ kind: "removed", part: { kind: "layer", id: "l" }, name: "Hotspots", by: { kind: "other", name: "Jonas" } });
    expect(historyOff(sequence)).toEqual({ kind: "missing", said: "Jonas removed the layer “Hotspots”" });
    sequence.halt({ kind: "ended" });
    const ended = { kind: "ended", said: "You can no longer edit this map" };
    expect(historyOff(sequence)).toEqual(ended);
    expect(historyOff(sequence, { kind: "other", name: "Jonas" })).toEqual(ended);
  });
});

describe("the hint while somebody draws", () => {
  const known = target(JONAS, [layer("Collisions")]);
  const redo = { action: "Nothing to redo", disabled: true, offered: false };

  it("offers the last point of an unfinished shape before anything else", () => {
    const point = { action: "Undo the last point", disabled: false, offered: true };
    for (const options of [{}, { saving: true }]) {
      expect(historyControl(history(known), "undo", { drawing: "point", ...options })).toEqual(point);
      expect(historyControl(history(null), "undo", { drawing: "point", ...options })).toEqual(point);
      expect(historyControl(history(known), "redo", { drawing: "point", ...options })).toEqual(redo);
    }
  });

  it("offers no point of a shape that stays as it is because the map takes no more changes", () => {
    const off = { kind: "stale-own" } as const;
    for (const way of ["undo", "redo"] as const)
      expect(historyControl(history(known), way, { drawing: "point", off })).toEqual(historyControl(history(known), way, { off }));
  });

  it("offers the change of a shape that is still on its way", () => {
    expect(historyControl(history(known), "undo", { drawing: "shape" })).toEqual({ action: "Undo your last change to the drawing", disabled: false, offered: true });
    expect(historyControl(history(known), "redo", { drawing: "shape" })).toEqual(redo);
  });

  it("waits for an edit that is on its way with it", () => {
    const words = "Undo Jonas’s change to Collisions";
    expect(historyControl(history(known), "undo", { me: ME, drawing: "shape", saving: true })).toMatchObject({ action: words, disabled: true });
    expect(historyControl(awaitingHistory(history(known)), "undo", { me: ME, drawing: "shape" })).toMatchObject({ action: words, disabled: true });
    expect(says(known, { drawing: "shape", off: { kind: "ended", said: "You can no longer edit this map" } })[0]).toBe("Undo is off: you can no longer edit this map.");
  });
});
