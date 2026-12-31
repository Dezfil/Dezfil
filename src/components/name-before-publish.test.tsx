import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BUILT_IN_PICTURE_BASEMAPS } from "@/lib/test-support/basemaps";
import type { MapWithLayers } from "@/lib/metadata/maps";
import type { MapOverview } from "./api";
import { PublishPopover } from "./builder/publish/PublishPopover";
import { MapsScreen } from "./MapsScreen";
import { SignedIn } from "./sharing/signed-in";
import { installDomHost, type HostElement } from "./testing/dom-host";

/**
 * A map nobody has named is asked for its name where it is published: in the
 * builder's panel and on the Maps page. The present name is filled in and may
 * be kept. The Maps page asks before it publishes any map, and names the
 * datasets the map reads. The server is a fake that keeps what it is sent.
 */
const lists = vi.hoisted(() => ({ world: null as unknown }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn() }) }));
vi.mock("@/components/theme", () => ({ useTheme: () => ({ theme: "light" }) }));
vi.mock("./use-view-prefs", async (original) => ({
  ...(await original<typeof import("./use-view-prefs")>()),
  useViewPrefs: () => ({ view: "grid", sort: "edited", settled: true, setView: vi.fn(), setSort: vi.fn() }),
}));
vi.mock("./scope/use-scope", () => ({ useProjectScope: () => ({ scope: { kind: "all" }, setScope: vi.fn() }) }));
vi.mock("./scope/use-scope-world", () => ({
  useScopeWorld: () => ({ state: { status: "ready", value: lists.world }, known: lists.world, retry: vi.fn(), mutate: vi.fn(), refresh: vi.fn() }),
}));

const bo = { name: "Bo Lindqvist", sqlName: "bo" };
const draft = (name: string) => ({
  id: "m", name, viewport: { lng: 0, lat: 0, zoom: 2 }, basemap: null, customBasemap: null, basemapLayers: null, layers: [],
  note: null, legendCorner: null, legendOrder: null, timeline: null, widgets: [], widgetsPublished: false, publishToken: null, publishedAt: null,
  published: false, createdAt: "2026-09-01T00:00:00Z", updatedAt: "2026-09-02T00:00:00Z", editRevision: "r1",
  projectId: null, owner: bo, home: bo.sqlName, layerCount: 1, layerColors: [],
}) as unknown as MapOverview & MapWithLayers;

let refusesName: boolean;
/** The mode the owner chose for the map's readers before. */
let chosen: "light" | "dark" | null, otherwise: boolean;
let writes: { method: string; url: string; body: unknown; basis: string | null }[];
let changed: ReturnType<typeof vi.fn<() => void>>;
let host: ReturnType<typeof installDomHost>;
let root: ReturnType<typeof createRoot>;
let container: HostElement;

beforeEach(() => {
  refusesName = false; chosen = null; otherwise = false; writes = []; changed = vi.fn();
  vi.stubGlobal("fetch", vi.fn(async (input: string, init?: RequestInit) => {
    const url = String(input), method = init?.method ?? "GET";
    if (method !== "GET") writes.push({ method, url, body: JSON.parse(String(init!.body)), basis: new Headers(init!.headers).get("X-Edit-Revision") });
    if (url === "/api/account") return Response.json({ account: { id: "a1", isAdmin: false } });
    if (url === "/api/maps/m/published-fields") return Response.json({ layers: [] });
    if (url === "/api/maps/m/dependencies") return Response.json({ datasets: [{ qualifiedName: "berths" }, { qualifiedName: "vera.wells" }] });
    if (method === "PATCH") {
      return refusesName ? Response.json({ error: { code: "invalid_request", message: "The name is too long." } }, { status: 400 })
        : Response.json({ id: "m", editRevision: "r2" });
    }
    if (url === "/api/maps/m/publish/settings") return Response.json({ published: false, theme: chosen, viewerControls: CONTROLS, revision: "s1" });
    if (url === "/api/maps/m/publish" && otherwise) return Response.json({ error: { code: "settings_changed", message: "Read them again." } }, { status: 409 });
    if (url === "/api/maps/m/publish") return Response.json({ token: "t", publishedAt: "2026-10-08T00:00:00Z", editRevision: "r3" });
    return Response.json({}, { status: 404 });
  }));
  host = installDomHost();
  Object.assign(host.window, { location: { origin: "https://maps.example.test" } });
  container = host.document.createElement("div");
  host.document.body.appendChild(container);
  root = createRoot(container as unknown as Element);
});
afterEach(() => {
  act(() => root.unmount());
  host.uninstall();
  vi.unstubAllGlobals();
});

const settle = async () => { for (let i = 0; i < 4; i += 1) await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); }); };
const field = () => host.document.querySelector('input[aria-describedby]');
const props = (element: HostElement) =>
  (element as unknown as Record<string, Record<string, (event: unknown) => void>>)[Object.keys(element).find(name => name.startsWith("__reactProps$"))!];
const type = (value: string) => act(async () => props(field()!).onChange({ target: { value } }));
const press = async (button: HostElement | null | undefined) => { await act(async () => button!.click()); await settle(); };
const enter = async () => { await act(async () => props(field()!).onKeyDown({ key: "Enter" })); await settle(); };
const named = (text: string) => host.document.querySelectorAll("button").find(button => button.textContent === text);
const RENAMED = { method: "PATCH", url: "/api/maps/m", body: { name: "Berths" } };
const CONTROLS = { tilt: false, fit: true, tooltips: true, tooltipButton: true, basemap: true, coords: true };
const PUBLISHED = { method: "POST", url: "/api/maps/m/publish", body: { theme: "light", settingsRevision: "s1" } };

describe("in the builder's panel", () => {
  const open = async (name: string) => {
    await act(async () => root.render(<PublishPopover map={draft(name)} onChange={changed} />));
    await settle();
  };

  it("names the map first, then publishes it", async () => {
    await open("Untitled map");
    expect((field() as unknown as { value: string }).value).toBe("Untitled map");
    await type("  Berths ");
    await press(named("Publish map"));
    expect(writes).toMatchObject([RENAMED, PUBLISHED]);
    expect(changed).toHaveBeenCalledOnce();
  });

  it("keeps the name on Enter and does not publish, however often it is pressed", async () => {
    await open("Untitled map");
    await enter();
    expect(writes).toEqual([]);
    await type("  Berths ");
    await enter();
    expect(writes).toMatchObject([RENAMED]);
    expect(changed).toHaveBeenCalledOnce();
    await open("Berths");
    await enter(); await enter();
    // The field stays with what was typed, and the button publishes.
    expect((field() as unknown as { value: string }).value).toBe("  Berths ");
    expect(writes).toHaveLength(1);
    await press(named("Publish map"));
    expect(writes).toMatchObject([RENAMED, PUBLISHED]);
  });

  it("says why Enter did not name the map, with the name still in the field", async () => {
    refusesName = true;
    await open("Untitled map");
    await type("Berths");
    await enter();
    expect(container.textContent).toContain("The name is too long.");
    expect((field() as unknown as { value: string }).value).toBe("Berths");
    expect(writes).toMatchObject([RENAMED]);
  });

  it("publishes under the present name when it is kept or the field is emptied", async () => {
    await open("Untitled map");
    await type("  ");
    await press(named("Publish map"));
    expect(writes).toMatchObject([PUBLISHED]);
  });

  it("publishes nothing under a name the server refuses, and says why", async () => {
    refusesName = true;
    await open("Untitled map");
    await type("Berths");
    await press(named("Publish map"));
    expect(writes).toMatchObject([RENAMED]);
    expect(container.textContent).toContain("The name is too long.");
    expect(changed).not.toHaveBeenCalled();
  });

  it("asks nothing of a map that has a name", async () => {
    await open("Berth occupancy");
    expect(field()).toBeNull();
    await press(named("Publish map"));
    expect(writes).toMatchObject([PUBLISHED]);
  });
});

describe("on the Maps page", () => {
  const open = async (name: string) => {
    lists.world = { projects: [], all: [], scoped: [draft(name)] };
    await act(async () => root.render(<SignedIn account={bo}><MapsScreen pictureBasemaps={BUILT_IN_PICTURE_BASEMAPS} /></SignedIn>));
    await settle();
    await press(container.querySelector(`button[aria-label="Publish ${name}"]`));
  };
  const question = () => host.document.querySelector('[role="dialog"]');

  it("asks before it publishes an unnamed map, and publishes it on the revision its name made", async () => {
    await open("Untitled map");
    expect(question()?.textContent).toContain("Publish Untitled map?");
    expect(writes).toEqual([]);
    await type("Berths");
    await enter();
    // Enter is for the name: only the button publishes.
    expect([question() !== null, writes]).toEqual([true, []]);
    await press(named("Publish map"));
    expect(question()).toBeNull();
    expect(writes).toEqual([{ ...RENAMED, basis: "r1" }, { ...PUBLISHED, basis: "r2" }]);
  });

  it("publishes with what was chosen for the readers, and takes the app's mode only where none was", async () => {
    chosen = "dark";
    await open("Berth occupancy");
    await press(named("Publish map"));
    expect(writes).toEqual([{ ...PUBLISHED, body: { settingsRevision: "s1" }, basis: "r1" }]);
  });

  it("names the choices it read, and says that the map is not published where they were others by then", async () => {
    otherwise = true;
    await open("Berth occupancy");
    await press(named("Publish map"));
    expect(writes).toEqual([{ ...PUBLISHED, basis: "r1" }]);
    expect(container.textContent).toContain("The map is not published. The choices for readers were changed elsewhere.");
  });

  it("sends nothing on Cancel, and keeps the present name when it is left as it is", async () => {
    await open("Untitled map");
    await press(named("Cancel"));
    expect([question(), writes]).toEqual([null, []]);
    await press(container.querySelector('button[aria-label="Publish Untitled map"]'));
    await press(named("Publish map"));
    expect(writes).toEqual([{ ...PUBLISHED, basis: "r1" }]);
  });

  it("names the datasets of any map before it publishes it, and asks a named one for no name", async () => {
    await open("Berth occupancy");
    expect(question()?.textContent).toContain("Publish Berth occupancy?");
    expect(question()?.textContent).toContain("This map reads the datasets berths and vera.wells.");
    expect([field(), writes]).toEqual([null, []]);
    await press(named("Publish map"));
    expect(question()).toBeNull();
    expect(writes).toEqual([{ ...PUBLISHED, basis: "r1" }]);
  });
});
