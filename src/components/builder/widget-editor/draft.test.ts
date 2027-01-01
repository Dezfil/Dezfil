import { describe, expect, it } from "vitest";
import type { MapWidget, WidgetType } from "@/lib/widgets";
import {
  WIDGET_TYPES,
  draftOf,
  draftOn,
  draftTouched,
  draftValid,
  emptyDraft,
  materialize,
  nextDraft,
  type Draft,
} from "./draft";

/** Every state the selector has to be offered in. */
const STATES: (WidgetType | null)[] = [null, ...WIDGET_TYPES];

const LAYER = "layer-1";

function typed(type: WidgetType): Draft {
  return nextDraft(emptyDraft(), { type }, LAYER);
}

describe("widget draft — the four types are always offerable", () => {
  it("offers all four types, in order", () => {
    expect(WIDGET_TYPES).toEqual(["formula", "category", "histogram", "note"]);
  });

  it("covers five draft states, the untyped one included", () => {
    expect(STATES).toHaveLength(5);
    expect(STATES[0]).toBeNull();
  });

  // The defect this feature fixes: Note was a one-way door. Every ordered
  // pair has to be reachable in a single patch, from every state.
  it("moves between any two types in one patch, from any state", () => {
    for (const from of STATES) {
      const start = from === null ? emptyDraft() : typed(from);
      for (const to of WIDGET_TYPES) {
        const next = nextDraft(start, { type: to }, LAYER);
        expect(next.type).toBe(to);
      }
    }
  });
});

describe("widget draft — type transitions", () => {
  it("seats a layer when a data type is chosen from untyped", () => {
    expect(typed("formula").layerId).toBe(LAYER);
  });

  it("clears the layer for a note", () => {
    expect(typed("note").layerId).toBeNull();
  });

  // The case the old UI could not reach: entering Note cleared the layer,
  // so leaving it has to seat one again — a one-layer map never renders
  // the Layer control to seat it by hand.
  it("re-seats a layer when leaving Note", () => {
    const note = typed("note");
    expect(note.layerId).toBeNull();
    expect(nextDraft(note, { type: "histogram" }, LAYER).layerId).toBe(LAYER);
  });

  it("leaves no layer to seat when the map has none", () => {
    expect(nextDraft(typed("note"), { type: "histogram" }, null).layerId)
      .toBeNull();
  });

  it("keeps the layer across a data-to-data switch", () => {
    const cat = nextDraft(typed("formula"), { layerId: "layer-2" }, LAYER);
    expect(nextDraft(cat, { type: "category" }, LAYER).layerId).toBe("layer-2");
  });

  it("resets the type-specific settings on a switch", () => {
    const formula: Draft = {
      ...typed("formula"),
      field: "riders",
      agg: "sum",
      unit: "trips",
      format: "compact",
    };
    const next = nextDraft(formula, { type: "category" }, LAYER);
    expect(next.field).toBeNull();
    expect(next.agg).toBe("count");
    expect(next.aggField).toBeNull();
    expect(next.unit).toBeNull();
    expect(next.format).toBeNull();
  });

  // Today's behavior, preserved deliberately: the note rides along between
  // data types and clears only when the Note boundary is crossed.
  it("keeps a formula's note across a data-to-data switch, clears it across Note", () => {
    const withNote: Draft = { ...typed("formula"), note: "under the number" };
    expect(nextDraft(withNote, { type: "histogram" }, LAYER).note).toBe(
      "under the number",
    );
    expect(nextDraft(withNote, { type: "note" }, LAYER).note).toBeNull();
  });

  it("clears the field when the layer changes", () => {
    const picked: Draft = { ...typed("histogram"), field: "riders" };
    expect(nextDraft(picked, { layerId: "layer-2" }, LAYER).field).toBeNull();
  });

  it("stops suggesting a title once the user has typed one", () => {
    const named = nextDraft(typed("formula"), { title: "Mine", titled: true }, LAYER);
    expect(nextDraft(named, { type: "histogram" }, LAYER).title).toBe("Mine");
    const unnamed = nextDraft(typed("formula"), { type: "note" }, LAYER);
    expect(unnamed.title).toBe("Note");
  });

  it.each<[string, WidgetType, Partial<Draft>, string]>([
    ["a count", "formula", {}, "Row count"],
    ["a sum", "formula", { agg: "sum", field: "population" }, "Sum of population"],
    ["an average", "formula", { agg: "avg", field: "price_eur" }, "Average of price eur"],
    ["the lowest", "formula", { agg: "min", field: "openedAt" }, "Lowest opened at"],
    ["the highest", "formula", { agg: "max", field: "Median income" }, "Highest Median income"],
    ["a number without its field", "formula", { agg: "sum" }, ""],
    ["categories", "category", { field: "borough" }, "By borough"],
    ["categories by a sum", "category", { field: "depth_class", agg: "sum", aggField: "km" }, "By depth class"],
    ["a histogram", "histogram", { field: "gi_star" }, "Gi star"],
    ["a histogram without its field", "histogram", {}, ""],
  ])("suggests a title in words for %s", (_case, type, patch, title) => {
    const next = nextDraft(typed(type), patch, LAYER);
    expect(next.title).toBe(title);
    expect(next.field).toBe(patch.field ?? null);
  });

  it("suggests no title that cannot be saved", () => {
    const field = "average_daily_traffic_volume_weekday_northbound_2024";
    const long = nextDraft(typed("formula"), { agg: "avg", field }, LAYER);
    expect(long.title).toBe("Average of average daily traffic volume weekday northbound…");
    expect(draftValid(long)).toBe(true);
  });

  it("keeps the title of a widget that is there, whoever wrote it", () => {
    const old = { ...materialize({ ...typed("formula"), agg: "sum", field: "population" }, "w", true), title: "sum population" };
    expect(nextDraft(draftOf(old), { field: "price" }, LAYER).title).toBe("sum population");
  });
});

describe("widget draft: the other kinds looked at", () => {
  const look = (d: Draft, ...kinds: WidgetType[]) => kinds.reduce((now, type) => nextDraft(now, { type }, LAYER), d);
  /** Every setting that a kind has a field for, changed. */
  const FILLED: Record<WidgetType, Partial<Draft>> = {
    formula: { layerId: "layer-2", agg: "sum", field: "riders", unit: "trips", format: "compact", note: "Weekdays only" },
    category: { layerId: "layer-2", field: "line", agg: "avg", aggField: "riders" },
    histogram: { layerId: "layer-2", field: "speed" },
    note: { note: "Counted by hand" },
  };
  const filled = (d: Draft, type: WidgetType): Draft => {
    const { layerId, ...rest } = FILLED[type], on = look(d, type);
    return nextDraft(layerId ? nextDraft(on, { layerId }, LAYER) : on, rest, LAYER);
  };
  const pairs = WIDGET_TYPES.flatMap((type) => WIDGET_TYPES.filter((other) => other !== type).map((other) => [type, other] as const));

  it.each(pairs)("gives a new %s back as it was typed after a look at %s", (type, other) => {
    const typedIn = filled(emptyDraft(), type);
    expect(look(typedIn, other, type)).toMatchObject({ type, ...FILLED[type] });
    // And after a look at all of them.
    expect(look(typedIn, ...WIDGET_TYPES.filter((each) => each !== type), type)).toMatchObject({ type, ...FILLED[type] });
  });

  it.each(pairs)("gives a saved %s back after a look at %s, with nothing unsaved in it", (type, other) => {
    const saved = materialize({ ...filled(emptyDraft(), type), title: "Mine" }, "w", true);
    const back = look(draftOf(saved), other, type);
    expect(materialize(back, "w", true)).toEqual(saved);
    expect([draftTouched(look(draftOf(saved), other), [saved]), draftTouched(back, [saved])]).toEqual([true, false]);
  });

  it("holds what was typed for each of them side by side", () => {
    const all = WIDGET_TYPES.reduce(filled, emptyDraft());
    for (const type of WIDGET_TYPES) expect(look(all, type), type).toMatchObject({ type, ...FILLED[type] });
  });

  it.each(WIDGET_TYPES)("saves a %s with its own settings alone, whatever was typed for the others", (type) => {
    const all = look(WIDGET_TYPES.reduce(filled, emptyDraft()), type);
    expect(materialize(all, "w", true)).toEqual(materialize({ ...filled(emptyDraft(), type), title: all.title }, "w", true));
  });

  it("starts a kind that was not looked at before afresh, on the layer in use", () => {
    expect(look(filled(emptyDraft(), "formula"), "category")).toMatchObject({ layerId: "layer-2", field: null, agg: "count", aggField: null, unit: null, format: null });
  });

  it("counts text typed for another kind as unsaved, and a look alone not", () => {
    const saved = materialize({ ...filled(emptyDraft(), "note"), title: "About" }, "w", true);
    const inches = look(nextDraft(look(draftOf(saved), "formula"), { unit: "inches" }, LAYER), "note");
    expect(materialize(inches, "w", true)).toEqual(saved);
    expect(draftTouched(inches, [saved])).toBe(true);
    expect(draftTouched(look(draftOf(saved), "formula", "category", "histogram", "note"), [saved])).toBe(false);
  });

  it("takes what the widget was saved with meanwhile, where only another kind was looked at", () => {
    const was = materialize({ ...filled(emptyDraft(), "note"), title: "About" }, "w", true), now = { ...was, note: "Counted by the city" };
    const away = look(draftOf(was), "formula");
    expect(look(draftOn(away, was, now), "note").note).toBe("Counted by the city");
    // Text of one's own is the later word.
    const own = look(nextDraft(draftOf(was), { note: "Counted twice" }, LAYER), "formula");
    expect(look(draftOn(own, was, now), "note").note).toBe("Counted twice");
  });

  it("leaves the words of the widget's own kind out of another one that is looked at", () => {
    const was = materialize({ ...filled(emptyDraft(), "formula"), title: "Stops", note: null, unit: null }, "w", true), now = { ...was, note: "As of 2026", unit: "stops" };
    const empty = draftOn(look(draftOf(was), "note"), was, now);
    expect([empty.type, empty.note, empty.unit]).toEqual(["note", null, null]);
    expect(draftValid(empty), "there is nothing to save in it").toBe(false);
    expect(look(empty, "formula")).toMatchObject({ note: "As of 2026", unit: "stops" });
  });

  it("finds the kind it was saved in meanwhile as the widget has it", () => {
    const was = materialize({ ...filled(emptyDraft(), "note"), title: "About" }, "w", true);
    const now = { ...materialize({ ...filled(emptyDraft(), "histogram"), title: "About" }, "w", true) };
    const back = look(draftOn(look(draftOf(was), "formula"), was, now), "histogram");
    expect(materialize(back, "w", true)).toEqual(now);
    expect(draftTouched(back, [now])).toBe(false);
  });
});

describe("widget draft — validity", () => {
  // An untyped draft being invalid is what keeps it out of the rail's live
  // preview and off the save action.
  it("never validates an untyped draft", () => {
    expect(draftValid(emptyDraft())).toBe(false);
    expect(
      draftValid({ ...emptyDraft(), title: "Anything", titled: true }),
    ).toBe(false);
  });

  it("validates a note only with text", () => {
    const note = nextDraft(typed("note"), { note: null }, LAYER);
    expect(draftValid(note)).toBe(false);
    expect(draftValid({ ...note, note: "   " })).toBe(false);
    expect(draftValid({ ...note, note: "hello" })).toBe(true);
  });

  it("validates a count formula without a field, others with one", () => {
    const f = typed("formula");
    expect(draftValid(f)).toBe(true);
    expect(draftValid({ ...f, agg: "sum" })).toBe(false);
    expect(draftValid({ ...f, agg: "sum", field: "riders" })).toBe(true);
  });

  it("requires a group-by field for a category, and an over-field when ranked", () => {
    const c = typed("category");
    expect(draftValid(c)).toBe(false);
    const grouped = { ...c, field: "borough", title: "By borough" };
    expect(draftValid(grouped)).toBe(true);
    expect(draftValid({ ...grouped, agg: "avg" })).toBe(false);
    expect(draftValid({ ...grouped, agg: "avg", aggField: "riders" })).toBe(true);
  });

  it("requires a title within the limit", () => {
    const f = typed("formula");
    expect(draftValid({ ...f, title: "  " })).toBe(false);
    expect(draftValid({ ...f, title: "x".repeat(400) })).toBe(false);
  });

  it("requires a layer for a data widget", () => {
    expect(draftValid({ ...typed("formula"), layerId: null })).toBe(false);
  });
});

describe("widget draft — round trip", () => {
  it("opens a saved widget on its own type and keeps its visibility", () => {
    const widget: MapWidget = {
      id: "w1",
      type: "category",
      layerId: LAYER,
      title: "By borough",
      field: "borough",
      agg: "count",
      aggField: null,
      unit: null,
      note: null,
      format: null,
      visible: false,
    };
    const d = draftOf(widget);
    expect(d.type).toBe("category");
    expect(d.titled).toBe(true);
    expect(materialize(d, "w1", false)).toEqual(widget);
  });
});

describe("widget draft: the widget changed under it", () => {
  const was: MapWidget = { id: "w", type: "formula", layerId: LAYER, title: "Speed", field: "speed", agg: "avg", aggField: null, unit: "km/h", note: null, format: null, visible: true };
  const on = (typedIn: Partial<Draft>, now: Partial<MapWidget>) =>
    materialize(draftOn({ ...draftOf(was), ...typedIn }, was, { ...was, ...now }), "w", true);

  it("keeps what was changed here and takes everything else from the widget", () => {
    expect(on({ title: "Mean speed" }, { unit: "mph", note: "2026 only" })).toMatchObject({ title: "Mean speed", unit: "mph", note: "2026 only", field: "speed" });
    expect(on({}, { title: "Pace", field: "pace", agg: "max" })).toMatchObject({ title: "Pace", field: "pace", agg: "max" });
    // Both changed the same setting: the editor's is the later word, and it is in sight.
    expect(on({ unit: "m/s" }, { unit: "mph" }).unit).toBe("m/s");
  });

  it("decides for the column and for what is counted of it one by one, on the same layer and in the same kind", () => {
    expect(on({ agg: "max" }, { field: "pace" })).toMatchObject({ agg: "max", field: "pace" });
    expect(on({ field: "length" }, { agg: "max" })).toMatchObject({ agg: "max", field: "length" });
    const list: MapWidget = { ...was, type: "category", field: "line", agg: "sum", aggField: "riders", unit: null };
    const onList = (typedIn: Partial<Draft>, now: Partial<MapWidget>) => materialize(draftOn({ ...draftOf(list), ...typedIn }, list, { ...list, ...now }), "w", true);
    expect(onList({ field: "city" }, { agg: "avg", aggField: "seats" })).toMatchObject({ field: "city", agg: "avg", aggField: "seats" });
    expect(onList({ aggField: "seats" }, { field: "city", agg: "max" })).toMatchObject({ field: "city", agg: "max", aggField: "seats" });
  });

  it("leaves no number without its column, and no column that was chosen here without its use", () => {
    // The other side went over to counting rows, which reads no column.
    expect(on({ agg: "max" }, { agg: "count", field: null })).toMatchObject({ agg: "max", field: "speed" });
    expect(on({ field: "length" }, { agg: "count", field: null })).toMatchObject({ agg: "avg", field: "length" });
    expect(on({ title: "Rows" }, { agg: "count", field: null })).toMatchObject({ agg: "count", field: null, title: "Rows" });
    expect(on({ agg: "count" }, { field: "pace" })).toMatchObject({ agg: "count", field: null });
  });

  it("takes a column only together with its layer and its kind", () => {
    expect(on({ field: "length", agg: "sum" }, { layerId: "layer-2", field: "riders" })).toMatchObject({ layerId: LAYER, field: "length", agg: "sum" });
    expect(on({ title: "Lines" }, { type: "category", field: "line", agg: "count", unit: null })).toMatchObject({ type: "category", field: "line", agg: "count", title: "Lines" });
    // A unit means nothing to a list of categories: the number stays one.
    expect(on({ unit: "m/s" }, { type: "category", field: "line", agg: "count", unit: null })).toMatchObject({ type: "formula", field: "speed", agg: "avg", unit: "m/s" });
  });
});
