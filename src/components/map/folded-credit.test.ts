import { beforeEach, expect, it } from "vitest";
import { startCreditFolded } from "./folded-credit";

/** The credit of a small map moves nothing while the map loads: folded from
 * the first line of it on, and left alone once somebody opened it. */
const classes = new Set<string>(), attributes = new Set<string>();
const credit = { classList: { remove: (name: string) => classes.delete(name) }, removeAttribute: (name: string) => attributes.delete(name) };
const listeners = new Map<string, Set<() => void>>();
const map = {
  getContainer: () => ({ querySelector: (selector: string) => (selector.split(".").every((name) => !name || classes.has(name)) ? credit : null) }) as unknown as HTMLElement,
  on: (type: string, listener: () => void) => { listeners.set(type, (listeners.get(type) ?? new Set()).add(listener)); },
  off: (type: string, listener: () => void) => { listeners.get(type)?.delete(listener); },
};
const fire = (type: "styledata" | "sourcedata") => [...(listeners.get(type) ?? [])].forEach((listener) => listener());
const open = () => { classes.add("maplibregl-compact").add("maplibregl-compact-show"); attributes.add("open"); };
const isOpen = () => classes.has("maplibregl-compact-show") || attributes.has("open");

beforeEach(() => {
  listeners.clear(); classes.clear(); attributes.clear();
  // MapLibre's control before a line of credit has come.
  classes.add("maplibregl-ctrl-attrib").add("maplibregl-attrib-empty");
});

it("folds the credit in the moment MapLibre opens it", () => {
  startCreditFolded(map);
  fire("styledata");
  open(); fire("sourcedata");
  expect(isOpen()).toBe(false);
});

it("folds a credit that is there from the start", () => {
  open();
  startCreditFolded(map);
  expect(isOpen()).toBe(false);
});

it("leaves it open for whoever opened it, while the map goes on loading", () => {
  startCreditFolded(map);
  open(); fire("styledata");
  open(); fire("sourcedata"); fire("styledata");
  expect(isOpen()).toBe(true);
});
