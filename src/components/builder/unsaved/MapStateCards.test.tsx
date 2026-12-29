import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { DocumentSequence } from "../../document-sequence";
import { aLayer, aMap } from "../../testing/a-map";
import { installDomHost, type HostElement } from "../../testing/dom-host";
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
  host = installDomHost();
  page = host.document.createElement("div");
  host.document.body.appendChild(page);
  root = createRoot(page as unknown as Element);
});
afterEach(() => { act(() => root.unmount()); host.uninstall(); vi.unstubAllGlobals(); });

const show = (node: ReactNode) => act(async () => root.render(node));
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
const failures = { map: "The server had a problem, so the basemap is back as it was before.", "layer:a": "No. A is back as it was before.", "layer:b": "The server had a problem. Try again.", fit: "Not here." };
const failureTitles = { map: { title: "Couldn’t save your last change", nth: 3 }, "layer:a": { title: "Couldn’t save your last change", nth: 1 }, "layer:b": { title: "Couldn’t delete B", nth: 2 } };
const mutations = (over: Partial<Mutations> = {}) => ({ stale: false, sequence: new DocumentSequence("map"), failures: {}, failureTitles: {}, clearFailure: vi.fn(), ...over }) as unknown as Mutations;
const halted = () => { const sequence = new DocumentSequence("map"); sequence.halt(); return sequence; };

it("keeps every failed save on its own card, under what is not saved, the newest first", async () => {
  const clearFailure = vi.fn();
  await show(<MapStateCards mapId="map" states={states} mutations={mutations({ stale: true, sequence: halted(), failures, failureTitles, clearFailure })} />);
  expect(cards()).toEqual(["Jonas saved a newer version of this map", "Couldn’t save your last change", "Couldn’t delete B", "Couldn’t save your last change"]);
  // What the panel says itself is not said here too.
  expect(page.textContent).not.toContain("Not here.");
  await act(async () => page.querySelector('[data-lane="layer:b"]')!.querySelector("button")!.click());
  expect(clearFailure.mock.calls).toEqual([["layer:b"]]);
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
  expect(cards()).toEqual(["You can no longer edit this map"]);
  expect(page.textContent).not.toContain("Jonas");
});
