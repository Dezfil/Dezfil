import { expect, it } from "vitest";
import type { FieldStats } from "@/lib/layer-fields";
import type { LayerFilter } from "@/lib/viz";
import { keptValues } from "./value-count";

const names = (n: number, from = 0) => Array.from({ length: n }, (_, i) => `v${i + from}`);
const text = (values: string[], truncated = false) => ({ kind: "text", values, truncated }) as FieldStats;
const filter = (values: string[], exclude?: boolean) => ({ field: "type", kind: "values", values, ...(exclude === undefined ? {} : { exclude }) }) as Extract<LayerFilter, { kind: "values" }>;

it.each<[string, Extract<LayerFilter, { kind: "values" }>, FieldStats | undefined, string | null]>([
  ["some", filter(names(11)), text(names(12)), "Keeps 11 of 12 values"],
  ["all", filter(names(12)), text(names(12)), "Keeps 12 of 12 values"],
  ["none", filter([]), text(names(12)), "Keeps 0 of 12 values"],
  ["one the data no longer has", filter([...names(3), "gone"]), text(names(12)), "Keeps 3 of 12 values"],
  ["only what the data no longer has", filter(["gone"]), text(names(12)), "Keeps 0 of 12 values"],
  ["the only one there is", filter(names(1)), text(names(1)), "Keeps 1 of 1 value"],
  ["what a filter that leaves out names", filter(names(2), true), text(names(12)), "Keeps 10 of 12 values"],
  ["everything, where what it leaves out is gone", filter(["gone"], true), text(names(12)), "Keeps 12 of 12 values"],
  ["the ticks, where the field has more than are listed", filter(names(40)), text(names(200), true), "Keeps 40 values"],
  ["the ticks, past the list too", filter([...names(1), "rare"]), text(names(200), true), "Keeps 2 values"],
  ["one tick", filter(names(1)), text(names(200), true), "Keeps 1 value"],
  ["what is left out, where the field has more than are listed", filter(names(2), true), text(names(200), true), "Leaves out 2 values"],
  ["the one left out", filter(names(1), true), text(names(200), true), "Leaves out 1 value"],
  ["values not read yet", filter(names(2)), undefined, null],
  ["a field without values", filter([]), text([]), null],
  ["a field that turned to numbers", filter(names(2)), { kind: "numeric", min: 1, max: 2 } as FieldStats, null],
])("counts %s", (_what, asked, stats, wanted) => {
  const kept = keptValues(asked, stats);
  expect(kept && `${kept.verb} ${kept.count} ${kept.noun}`).toBe(wanted);
});
