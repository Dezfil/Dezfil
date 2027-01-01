import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { closePrivateState, openPrivateState } from "../../auth/private-state";
import { keepTyped } from "../../auth/typed-text";
import { DocumentSequence } from "../../document-sequence";
import { installStores, keysOf } from "../../testing/browser-store";
import { aLayer, aMap } from "../../testing/a-map";
import { installDomHost, type HostElement } from "../../testing/dom-host";
import type { KeptChanges } from "../builder-drafts";
import type { useBuilderMutations } from "../use-builder-mutations";
import { mapChanges } from "./map-changes";
import { MapStateCards } from "./MapStateCards";
import { NOTHING_UNSAVED } from "./marks";
import type { MapStates } from "./use-map-states";

type Mutations = ReturnType<typeof useBuilderMutations>;
let host: ReturnType<typeof installDomHost>;
let root: ReturnType<typeof createRoot>;
let page: HostElement;
beforeEach(() => {
  guard.asks = [];
  host = installDomHost();
  page = host.document.createElement("div");
  host.document.body.appendChild(page);
  root = createRoot(page as unknown as Element);
});
afterEach(() => { act(() => root.unmount()); host.uninstall(); vi.unstubAllGlobals(); });

const show = (node: ReactNode) => act(async () => root.render(node));
const guard = vi.hoisted(() => ({ asks: [] as boolean[] }));
vi.mock("../../use-unsaved-navigation", () => ({ useUnsavedNavigation: (asks: boolean) => { guard.asks.push(asks); } }));
const press = (label: string) => act(async () => {
  page.querySelectorAll("button").find((b) => b.textContent!.trim() === label)!.click();
  await new Promise((done) => setTimeout(done, 0));
});
const cards = () => page.querySelectorAll("[data-state-card]").map((card) => card.querySelector("p")!.textContent);
const held = aMap({ layers: [aLayer({ sql: "SELECT 1", visible: false })] });
const states: Pick<MapStates, "unsaved" | "askLater"> = {
  unsaved: { ...NOTHING_UNSAVED, saver: { kind: "other", name: "Jonas" }, changes: mapChanges({ saved: aMap(), held, typed: {}, open: null }) },
  askLater: vi.fn(),
};
const failures = { "layer:a": "No.", "layer:b": "The server had a problem. Try again.", fit: "Not here." };
const failureTitles = { "layer:a": { title: "Couldn’t duplicate A", nth: 1 }, "layer:b": { title: "Couldn’t delete B", nth: 2 } };
const mutations = (over: Partial<Mutations> = {}) => ({ stale: false, kept: null, sequence: new DocumentSequence("map"), failures: {}, failureTitles: {}, clearFailure: vi.fn(), ...over }) as unknown as Mutations;
const halted = () => { const sequence = new DocumentSequence("map"); sequence.halt(); return sequence; };

it("keeps every act that failed on its own card, under what is not saved, the newest first", async () => {
  const clearFailure = vi.fn();
  await show(<MapStateCards mapId="map" states={states} mutations={mutations({ stale: true, sequence: halted(), failures, failureTitles, clearFailure })} />);
  expect(cards()).toEqual(["Jonas saved a newer version of this map", "Couldn’t delete B", "Couldn’t duplicate A"]);
  // What the panel says itself is not said here too.
  expect(page.textContent).not.toContain("Not here.");
  await act(async () => page.querySelector('[data-lane="layer:b"]')!.querySelector("button")!.click());
  expect(clearFailure.mock.calls).toEqual([["layer:b"]]);
});

const refused = aMap({ layers: [aLayer({ legendTitle: "Per 100k" })], basemap: "dark", name: "Crashes" });
const lanes: KeptChanges["lanes"] = [
  { lane: "layer:collisions", layerId: "collisions", count: 1, reason: null, nth: 2, trying: false },
  { lane: "map", count: 2, reason: "No.", nth: 1, trying: false },
];
const kept = (over: Partial<KeptChanges["lanes"][number]> = {}): KeptChanges => ({ saved: aMap(), held: refused, lanes: lanes.map((lane) => ({ ...lane, ...over })) });
const left = { ...states, unsaved: { ...NOTHING_UNSAVED, changes: mapChanges({ saved: aMap(), held: refused, typed: {}, open: null }) } };

it("says of each failed save why and what is still here, sends it again or takes it back, and asks before leaving", async () => {
  const again = vi.fn(), dismissKept = vi.fn(), of = (over = {}) => mutations({ kept: kept(over), dismissKept, drafts: { again } as unknown as Mutations["drafts"] });
  await show(<MapStateCards mapId="map" states={left} mutations={of()} />);
  expect(page.querySelectorAll("[data-state-card]").map((card) => card.querySelectorAll("p").map((p) => p.textContent))).toEqual([
    ["Couldn’t save your last change", "The server had a problem. The new legend title is still here, but only on this page."],
    ["Couldn’t save your last changes", "No. Your changes to the name and the basemap are still here, but only on this page."],
  ]);
  await act(async () => { await new Promise((done) => setTimeout(done, 0)); });
  expect(page.querySelector('[data-state-news="urgent"]')!.textContent).toBe("Couldn’t save your last change. The server had a problem. The new legend title is still here, but only on this page.");
  expect(guard.asks.at(-1)).toBe(true);
  await press("Try again");
  await press("Dismiss");
  expect([again.mock.calls, dismissKept.mock.calls]).toEqual([[["layer:collisions"]], [["layer:collisions"]]]);
  // On its way: neither is offered twice.
  await show(<MapStateCards mapId="map" states={left} mutations={of({ trying: true })} />);
  expect(page.querySelectorAll("button").map((b) => b.getAttribute("aria-disabled") ?? String(b.hasAttribute("disabled")))).toEqual(["true", "true", "true", "true"]);
});

it("makes room for the one card about everything once somebody else saved first", async () => {
  await show(<MapStateCards mapId="map" states={left} mutations={mutations({ stale: true, sequence: halted(), kept: kept() })} />);
  expect(cards()).toHaveLength(1);
  expect(page.textContent).toContain("Your changes to Collisions, the name and the basemap are not saved.");
});

it.each([["undo", "Nothing was undone."], ["redo", "Nothing was redone."]] as const)("says of an %s that nothing happened, and not that a change is lost", async (step, words) => {
  const sequence = new DocumentSequence("map"), none = { ...states, unsaved: { ...states.unsaved, changes: [] } };
  await sequence.observe(Response.json({ error: { code: "stale_revision", message: "" } }, { status: 409 }), "POST", "", undefined, step);
  await show(<MapStateCards mapId="map" states={none} mutations={mutations({ stale: true, sequence })} />);
  expect(cards()).toEqual(["Jonas saved a newer version of this map"]);
  expect(page.textContent).toContain(words);
  expect(page.textContent).not.toContain("not saved");
  // So there is nothing to ask about before the page is left.
  expect(guard.asks).not.toContain(true);
  // What was changed besides is still not saved.
  await show(<MapStateCards mapId="map" states={states} mutations={mutations({ stale: true, sequence })} />);
  expect(page.textContent).toContain("Your changes to Collisions are not saved.");
  expect(guard.asks).toContain(true);
  // An edit that was refused is what the page says it is.
  const edit = halted();
  await show(<MapStateCards mapId="map" states={none} mutations={mutations({ stale: true, sequence: edit })} />);
  expect(page.textContent).toContain("Your last change is not saved.");
});

it("asks before it drops the changes, one row for each, and reads the map in place", async () => {
  const sequence = halted(), recovered = vi.fn(), fresh = { ...aMap({ layers: [] }), editRevision: "new" };
  vi.stubGlobal("fetch", vi.fn(async () => Response.json(fresh)));
  await show(<MapStateCards mapId="map" states={states} mutations={mutations({ stale: true, sequence })} onRecovered={recovered} />);
  expect(page.textContent).toContain("Your changes to Collisions are not saved. They are still here, marked unsaved.");
  await press("Reload…");
  expect(states.askLater).toHaveBeenCalled();
  expect(page.querySelectorAll("li").map((row) => row.textContent)).toEqual(["Collisions: SQLSELECT 1 Copy SQL", "CollisionsHidden on the map."]);
  await press("Not now");
  expect(recovered).not.toHaveBeenCalled();
  await press("Reload…");
  await press("Drop my changes and reload");
  expect(recovered).toHaveBeenCalledWith({ map: fresh, renders: {} });
  expect(sequence.disposed).toBe(true);
});

it("gives up the query that it named as lost, and no other that is typed", async () => {
  const { tab } = installStores(), kept = { sql: "SELECT 1", seed: null, name: { text: "", typed: false }, view: "sql", sent: false, stored: "SELECT 2", begunFrom: "SELECT 2" };
  openPrivateState("alice", "first");
  for (const layer of ["collisions", "berths", ""]) keepTyped(["map", "query", layer], () => (layer ? kept : { ...kept, stored: null, begunFrom: null }), true);
  vi.stubGlobal("fetch", vi.fn(async () => Response.json({ ...aMap({ layers: [] }), editRevision: "new" })));
  await show(<MapStateCards mapId="map" states={states} mutations={mutations({ stale: true, sequence: halted() })} />);
  await press("Reload…");
  expect(keysOf(tab).filter((key) => key.includes("query"))).toHaveLength(3);
  await press("Drop my changes and reload");
  expect(keysOf(tab).filter((key) => key.includes("query")).map((key) => key.slice(key.indexOf("["))).sort()).toEqual(['["map","query",""]', '["map","query","berths"]']);
  closePrivateState();
});

it("keeps everything where the reload fails, and says it of the connection only then", async () => {
  const sequence = halted(), recovered = vi.fn();
  vi.stubGlobal("fetch", vi.fn(async () => { throw new TypeError("Failed to fetch"); }));
  await show(<MapStateCards mapId="map" states={states} mutations={mutations({ stale: true, sequence })} onRecovered={recovered} />);
  await press("Reload…");
  await press("Drop my changes and reload");
  expect(cards()).toEqual(["Couldn’t reload"]);
  expect([sequence.disposed, recovered.mock.calls.length]).toEqual([false, 0]);
  // The map went out of reach meanwhile.
  vi.stubGlobal("fetch", vi.fn(async () => Response.json({ error: { code: "not_found", message: "No" } }, { status: 404 })));
  await press("Try again");
  expect([sequence.accessLost, sequence.disposed]).toEqual([true, false]);
  expect(cards()).toEqual(["This map is no longer available"]);
  expect(page.querySelectorAll("button").map((b) => b.textContent!.trim())).toEqual(["Go to Maps…"]);
  expect(page.textContent).not.toContain("Jonas");
});
