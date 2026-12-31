import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { bboxAreaKm2, type Bbox } from "@/lib/bbox";
import { closePrivateState, openPrivateState } from "./auth/private-state";
import { OsmPane } from "./OsmPane";
import { OverturePane } from "./OverturePane";
import { OWN_AREA, ZOOM_FIRST } from "./area-line";
import { HostElement } from "./testing/dom-host";
import { mountForm } from "./testing/field-host";
import { MercatorMap, PLACE } from "./testing/mercator-map";

/**
 * Where the area of an import starts and what the page says of it: both
 * panes with their real map component, over a renderer that draws nothing.
 */
const editor = vi.hoisted(() => ({ value: "", change: null as ((text: string) => void) | null }));
vi.mock("next/dynamic", async () => {
  const { MiniMap } = await import("./MiniMap");
  return {
    default: (load: () => unknown) => String(load).includes("MiniMap") ? MiniMap
      : function Editor({ value, onChange }: { value: string; onChange: (text: string) => void }) { Object.assign(editor, { value, change: onChange }); return null; },
  };
});
vi.mock("@/lib/maplibre", async (original) => {
  const { MercatorMap: Map } = await import("./testing/mercator-map");
  return { ...await original<typeof import("@/lib/maplibre")>(), Map };
});

const BERLIN: Bbox = [13.1, 52.35, 13.75, 52.68];
const FRANCE: Bbox = [-5.1, 41.3, 9.6, 51.1];
const NOTHING_FOUND = { geojson: { type: "FeatureCollection", features: [] }, featureCount: 0, truncated: false, cap: 1000 };
const [RELEASE, OLDER] = ["2026-06-17.0", "2026-05-20.0"];

let page: ReturnType<typeof mountForm>;
let answers: Record<string, unknown>;
let asked: { path: string; body: Record<string, unknown> | null }[];
/** Holds the start and the limits back until it is done. */
let held: Promise<void> | null;
beforeEach(() => {
  answers = {
    "/api/config": { importAreaKm2: { overture: 25_000, osm: 10_000 } },
    "/api/imports/start-area": { area: BERLIN },
    "/api/imports/overture/releases": { releases: [RELEASE, OLDER], latest: RELEASE },
    "/api/imports/overture/preview": NOTHING_FOUND,
    "/api/imports/osm/preview": NOTHING_FOUND,
    "/api/imports/overture/divisions/countries": { countries: [{ code: "FR", name: "France", bbox: FRANCE }] },
  };
  asked = [];
  held = null;
  vi.stubGlobal("fetch", vi.fn(async (input: string, init?: RequestInit) => {
    const path = input.split("?")[0];
    asked.push({ path: input, body: init?.body ? JSON.parse(String(init.body)) as Record<string, unknown> : null });
    if (path === "/api/imports/start-area" || path === "/api/config") await held;
    const answer = answers[path];
    if (typeof answer === "function") return (answer as (query: URLSearchParams) => Promise<Response>)(new URLSearchParams(input.split("?")[1]));
    return path in answers ? Response.json(answer) : new Promise<Response>(() => {});
  }));
  (HostElement.prototype as unknown as { getBoundingClientRect: () => object }).getBoundingClientRect = () => ({ left: 0, top: 0, ...PLACE });
  page = mountForm();
  Object.assign(window, { setTimeout, clearTimeout });
});
afterEach(() => {
  page.unmount();
  // A query typed in one test is kept for the next opening.
  closePrivateState(); openPrivateState("alice");
  delete (HostElement.prototype as unknown as { getBoundingClientRect?: unknown }).getBoundingClientRect;
  vi.unstubAllGlobals();
});

const map = () => MercatorMap.last!;
const line = () => page.one("[data-area-line]").querySelector("b")!.textContent;
const problem = () => page.document.getElementById("query-area-problem")?.textContent ?? "";
const said = () => page.one("[data-area-line]").querySelectorAll("[aria-live]").map((one) => one.textContent).filter(Boolean).join(" ");
const rectangle = () => page.all("[data-corner]").length === 4;
const [PREVIEW, IMPORT] = ["Preview on map", "Import as table"];
const off = () => [PREVIEW, IMPORT].map((label) => page.button(label).disabled);
const posts = () => asked.filter(({ body }) => body);
const press = async (label: string) => { await page.press(page.button(label)); await page.settle(); };
const view = () => ({ ...map().getCenter(), zoom: map().getZoom() });
/** The person moves the map. */
const move = (zoom: number, center?: { lng: number; lat: number }) => act(async () => map().jumpTo({ zoom, center }, { originalEvent: {} }));
const load = () => act(async () => map().tell("load"));

type Opened = { projectId?: string; initialViewport?: { lng: number; lat: number; zoom: number } };
async function open(pane: "overture" | "osm", props: Opened = {}) {
  await page.render(pane === "osm" ? <OsmPane place="map m" onTableCreated={() => {}} {...props} /> : <OverturePane onTableCreated={() => {}} {...props} />);
  await load();
  await page.settle();
}
/** What the preview asks for. */
async function bboxAsked() {
  await press(PREVIEW);
  const body = posts().at(-1)!.body as { bbox?: Bbox; scope?: { bbox?: Bbox } };
  return (body.bbox ?? body.scope?.bbox)!;
}
const near = (a: Bbox, b: Bbox) => a.forEach((n, i) => expect(n).toBeCloseTo(b[i], 5));

describe("the first area", () => {
  it.each(["overture", "osm"] as const)("lies around the person's data in %s, with a little room", async (pane) => {
    await open(pane);
    if (pane === "osm") await press("Buildings");
    expect(line()).toMatch(/^\d,\d{3} of up to (25|10),000 km²$/);
    expect(rectangle()).toBe(true);
    expect(off()).toEqual([false, false]);
    near(await bboxAsked(), [13.0675, 52.3335, 13.7825, 52.6965]);
  });

  it("is asked of the project the window was opened in", async () => {
    await open("overture", { projectId: "p 1" });
    expect(asked.map(({ path }) => path)).toContain("/api/imports/start-area?project=p%201");
  });

  it("is cut to the limit around its middle", async () => {
    answers["/api/imports/start-area"] = { area: FRANCE };
    await open("overture");
    expect(problem()).toBe("");
    const box = await bboxAsked();
    expect(bboxAreaKm2(box)).toBeGreaterThan(24_000);
    expect(bboxAreaKm2(box)).toBeLessThanOrEqual(25_000);
    expect((box[0] + box[2]) / 2).toBeCloseTo((FRANCE[0] + FRANCE[2]) / 2, 5);
  });

  it("gives a table of one point an area too", async () => {
    answers["/api/imports/start-area"] = { area: [13.4, 52.5, 13.4, 52.5] };
    await open("overture");
    expect(line()).toBe("4.0 of up to 25,000 km²");
    expect(off()).toEqual([false, false]);
  });

  it("follows a limit an administrator changed", async () => {
    answers["/api/config"] = { importAreaKm2: { overture: 100, osm: 100 } };
    await open("overture");
    expect(line()).toMatch(/^99(\.\d)? of up to 100 km²$/);
    expect(off()).toEqual([false, false]);
  });

  it("stands without a limit when none could be read: the server still refuses", async () => {
    answers["/api/config"] = {};
    await open("overture");
    expect(line()).toMatch(/^\d,\d{3} km²$/);
    expect(off()).toEqual([false, false]);
  });
});

describe("without a table that has a place", () => {
  it.each(["overture", "osm"] as const)("%s shows the world and asks to come closer, then has a rectangle", async (pane) => {
    answers["/api/imports/start-area"] = { area: null };
    await open(pane);
    if (pane === "osm") await press("Buildings");
    expect({ line: line(), said: said(), rectangle: rectangle(), off: off(), zoom: map().getZoom() })
      .toEqual({ line: ZOOM_FIRST, said: ZOOM_FIRST, rectangle: false, off: [true, true], zoom: 1.2 });
    expect(page.main.textContent.split(ZOOM_FIRST)).toHaveLength(4);
    await move(4);
    expect(rectangle(), "still too much").toBe(false);
    await move(10);
    expect({ rectangle: rectangle(), off: off(), problem: problem() }).toEqual({ rectangle: true, off: [false, false], problem: "" });
    expect(line()).toMatch(/^[\d,]+ of up to/);
    // Once it is there it stays, and the line says what is wrong.
    await move(3);
    expect({ rectangle: rectangle(), off: off(), problem: problem() })
      .toEqual({ rectangle: true, off: [true, true], problem: `Too big to import. Zoom in: up to ${pane === "osm" ? "10" : "25"},000 km² at once.` });
    expect(posts()).toEqual([]);
  });
});

describe("inside a map", () => {
  it("starts in the map's own view, and asks for no other place", async () => {
    const initialViewport = { lng: 2.35, lat: 48.85, zoom: 11 };
    await open("overture", { initialViewport });
    expect(view()).toMatchObject({ zoom: 11, lng: expect.closeTo(2.35, 6), lat: expect.closeTo(48.85, 6) });
    expect(asked.some(({ path }) => path.startsWith("/api/imports/start-area"))).toBe(false);
    expect(off()).toEqual([false, false]);
  });

  it("cuts the rectangle to the limit where the view shows more", async () => {
    const initialViewport = { lng: 2.35, lat: 48.85, zoom: 7 };
    await open("overture", { initialViewport });
    expect(view().zoom, "the map stays").toBe(7);
    expect({ problem: problem(), off: off() }).toEqual({ problem: "", off: [false, false] });
    expect(bboxAreaKm2(await bboxAsked())).toBeGreaterThan(24_000);
  });

  const WORLD = { lng: -166.3, lat: -9.3, zoom: 0.86 };

  it.each(["overture", "osm"] as const)("%s goes to the person's data where the view shows too much, never to the view's middle", async (pane) => {
    await open(pane, { initialViewport: WORLD, projectId: "p 1" });
    if (pane === "osm") await press("Buildings");
    expect(asked.map(({ path }) => path).filter((path) => path.startsWith("/api/imports/start-area"))).toEqual(["/api/imports/start-area?project=p%201"]);
    expect({ rectangle: rectangle(), problem: problem(), off: off() }).toEqual({ rectangle: true, problem: "", off: [false, false] });
    near(await bboxAsked(), [13.0675, 52.3335, 13.7825, 52.6965]);
  });

  it.each(["overture", "osm"] as const)("%s stays on a view that shows too much, and asks to come closer, where there is no data to go to", async (pane) => {
    answers["/api/imports/start-area"] = { area: null };
    await open(pane, { initialViewport: WORLD });
    if (pane === "osm") await press("Buildings");
    expect(view()).toEqual({ lng: expect.closeTo(WORLD.lng, 6), lat: expect.closeTo(WORLD.lat, 6), zoom: WORLD.zoom });
    expect({ rectangle: rectangle(), line: line(), off: off() }).toEqual({ rectangle: false, line: ZOOM_FIRST, off: [true, true] });
    await move(10, { lng: 139.7, lat: 35.7 });
    expect({ rectangle: rectangle(), off: off() }).toEqual({ rectangle: true, off: [false, false] });
  });
});

/** The window grows while it opens, and with it the map's place in it. */
describe("a window that is still growing", () => {
  const FULL = { ...PLACE };
  const size = (share: number) => act(async () => {
    Object.assign(PLACE, { width: FULL.width * share, height: FULL.height * share });
    // What the real one tells, in its order.
    for (const type of ["movestart", "move", "resize", "moveend"]) map()?.tell(type);
  });
  /** The person takes hold of a corner. */
  const hold = async (name: string) => {
    const corner = page.one(`[data-corner="${name}"]`);
    Object.assign(corner, { setPointerCapture() {}, releasePointerCapture() {} });
    await act(async () => page.props(corner).onPointerDown!({ preventDefault() {}, stopPropagation() {}, currentTarget: corner, pointerId: 1 }));
  };
  beforeEach(() => { Object.assign(PLACE, { width: FULL.width / 2, height: FULL.height / 2 }); });
  afterEach(() => { Object.assign(PLACE, FULL); });

  const STARTS: [string, Opened, Bbox | null][] = [
    ["around the data", {}, FRANCE],
    ["in a map's own view", { initialViewport: { lng: 2.35, lat: 48.85, zoom: 7 } }, null],
    ["in a map of the world", { initialViewport: { lng: -166.3, lat: -9.3, zoom: 0.86 } }, FRANCE],
  ];
  it.each(STARTS)("keeps the first area within the limit, %s", async (_, props, area) => {
    answers["/api/imports/start-area"] = { area };
    await open("overture", props);
    for (const share of [0.7, 0.9, 1]) { await size(share); await page.settle(); }
    expect({ problem: problem(), off: off() }).toEqual({ problem: "", off: [false, false] });
    const box = await bboxAsked();
    expect(bboxAreaKm2(box)).toBeGreaterThan(24_000);
    expect(bboxAreaKm2(box)).toBeLessThanOrEqual(25_000);
    expect(asked.filter(({ path }) => path.startsWith("/api/imports/start-area")).length, "the data is asked for once").toBe(area ? 1 : 0);
  });

  it("goes to the data when only the full window shows too much", async () => {
    // At this zoom the small window's rectangle is large enough to hold, the full one's is not.
    await open("overture", { initialViewport: { lng: 2.35, lat: 48.85, zoom: 5.1 } });
    expect(view().lng, "the small window stays").toBeCloseTo(2.35, 6);
    await size(1);
    await page.settle();
    expect(view().lng).toBeCloseTo(13.42, 1);
    expect(off()).toEqual([false, false]);
  });

  it("leaves a rectangle taken hold of while the data was still being asked for", async () => {
    let arrive = () => {};
    answers["/api/imports/start-area"] = () => new Promise<Response>((resolve) => { arrive = () => resolve(Response.json({ area: BERLIN })); });
    await open("overture", { initialViewport: { lng: 2.35, lat: 48.85, zoom: 5.1 } });
    await size(1);
    expect(asked.some(({ path }) => path.startsWith("/api/imports/start-area")), "the harness: it is being asked").toBe(true);
    await hold("nw");
    const before = { view: view(), line: line() };
    arrive();
    await page.settle();
    expect({ rectangle: rectangle(), view: view(), line: line() }).toEqual({ rectangle: true, ...before });
  });

  it("comes back to the same area after a boundary, during which the window grew", async () => {
    answers["/api/imports/start-area"] = { area: FRANCE };
    await open("overture");
    const first = await bboxAsked();
    await press("Boundaries");
    await act(async () => page.props(page.one("[id=\"ovt-country\"]")).onChange!({ target: { value: "FR" } }));
    await page.settle();
    await size(1);
    await press("Box");
    await page.settle();
    near(await bboxAsked(), first);
  });

  it("leaves a map the person moved, and a rectangle they took hold of", async () => {
    await open("overture");
    await move(9, { lng: 100, lat: 14 });
    const mine = view();
    await size(1);
    expect(view()).toEqual(mine);

    page.unmount();
    page = mountForm();
    Object.assign(window, { setTimeout, clearTimeout });
    await size(0.5);
    await open("overture");
    const before = view();
    await hold("nw");
    await size(1);
    expect(view()).toEqual(before);
  });
});

describe("after the first area", () => {
  it("a theme with a smaller limit moves nothing and says so", async () => {
    answers["/api/imports/start-area"] = { area: FRANCE };
    await open("overture");
    const before = { view: view(), box: await bboxAsked() };
    const sent = posts().length;
    await press("Addresses");
    expect({ line: line(), problem: problem(), off: off() })
      .toEqual({ line: "24,750 km²", problem: "Too big to import. Zoom in: up to 5,000 km² at once.", off: [true, true] });
    expect(page.document.getElementById("query-area-problem")!.getAttribute("data-tone")).toBe("warn");
    expect(view()).toEqual(before.view);
    expect(posts(), "nothing was asked").toHaveLength(sent);
    await press("Places");
    near(await bboxAsked(), before.box);
  });

  it("comes back to its place after a boundary", async () => {
    await open("overture");
    const before = await bboxAsked();
    await move(9.5);
    const mine = view();
    await press("Boundaries");
    await act(async () => page.props(page.one("[id=\"ovt-country\"]")).onChange!({ target: { value: "FR" } }));
    await page.settle();
    expect(view().zoom, "the map shows the country").toBeLessThan(mine.zoom);
    await press("Box");
    expect(view()).toEqual({ lng: expect.closeTo(mine.lng, 9), lat: expect.closeTo(mine.lat, 9), zoom: mine.zoom });
    expect(before).not.toEqual(await bboxAsked());
  });
});

describe("a start that is known late", () => {
  const IN_A_MAP: Opened = { initialViewport: { lng: 2.35, lat: 48.85, zoom: 2 } };
  /** Opens a pane whose start waits, lets the person act, and then lets it come. */
  async function late(pane: "overture" | "osm", props: Opened, act: () => Promise<void>) {
    let arrive = () => {};
    held = new Promise((resolve) => { arrive = resolve; });
    await open(pane, props);
    await act();
    const before = view();
    arrive();
    await page.settle();
    await page.settle();
    expect(asked.map(({ path }) => path), "the harness: it was asked").toContain("/api/config");
    expect(view(), "the map stays where the person has it").toEqual(before);
  }
  const PLACES: [string, Opened][] = [["around the data", {}], ["inside a map", IN_A_MAP]];

  it.each(PLACES)("leaves a map the person moved, %s", async (_, props) => {
    await late("overture", props, () => move(9, { lng: 100, lat: 14 }));
    expect({ rectangle: rectangle(), off: off() }).toEqual({ rectangle: true, off: [false, false] });
  });

  it.each(PLACES)("asks to come closer where the person zoomed out, %s", async (_, props) => {
    await late("overture", props, () => move(3));
    expect({ rectangle: rectangle(), line: line(), off: off() }).toEqual({ rectangle: false, line: ZOOM_FIRST, off: [true, true] });
    await move(10);
    expect({ rectangle: rectangle(), off: off() }).toEqual({ rectangle: true, off: [false, false] });
  });

  it.each(PLACES)("leaves a map the person began to draw on, %s", async (_, props) => {
    await late("osm", props, async () => {
      await press("Polygon");
      await act(async () => map().tell("click", { lngLat: { lng: 20, lat: 40 }, point: { x: 500, y: 200 } }));
    });
    expect(page.all("circle"), "the point is still there").toHaveLength(1);
  });

  it.each(PLACES)("leaves a map on which the person picked a shape, %s", async (_, props) => {
    const square = { type: "Polygon", coordinates: [[[2, 48], [2.5, 48], [2.5, 48.5], [2, 48.5], [2, 48]]] };
    answers["/api/tables"] = [{ name: "parks", geometryColumn: "geom", geometryType: "Polygon", rowCount: 1 }];
    answers["/api/tables/parks/features"] = { ok: true, geojson: { type: "FeatureCollection", features: [{ type: "Feature", id: 7, properties: {}, geometry: square }] } };
    await late("overture", props, async () => {
      await press("Polygon");
      await press("Select from Layer");
      map().hits = [{ source: "tbl-parks", id: 7 }];
      await act(async () => map().tell("click", { lngLat: { lng: 2.2, lat: 48.2 }, point: { x: 400, y: 300 } }));
    });
    expect(page.one("[data-area-line]").textContent).toContain("Feature from parks");
  });
});

describe("a boundary in another release", () => {
  const BIG = FRANCE, SMALL: Bbox = [2, 48, 3, 49];
  const boxes: Record<string, Bbox> = { [RELEASE]: BIG, [OLDER]: SMALL };
  const select = (id: string, value: string) => act(async () => page.props(page.one(`[id="${id}"]`)).onChange!({ target: { value } }));
  const lineOrNone = () => page.all("[data-area-line]").length ? line() : null;
  /** The routes of the boundaries, by release; the older one's wait to be let through. */
  let through: () => void;
  beforeEach(() => {
    const gate = new Promise<void>((resolve) => { through = resolve; });
    const by = (answer: (box: Bbox) => object) => async (query: URLSearchParams) => {
      const release = query.get("release") || RELEASE;
      if (release === OLDER) await gate;
      return Response.json({ release, ...answer(boxes[release]) });
    };
    answers["/api/imports/overture/divisions/countries"] = by((bbox) => ({ countries: [{ code: "FR", name: "France", bbox }] }));
    answers["/api/imports/overture/divisions/states"] = by((bbox) => ({ states: [{ code: "FR-IDF", name: "Île-de-France", bbox }] }));
    answers["/api/imports/overture/divisions/search"] = by((bbox) => ({ matches: [{ id: "other", name: "Paris", kind: "City", region: null, bbox: BIG }, { id: "p", name: "Paris", kind: "City", region: "IDF", bbox }] }));
  });

  const KINDS: [string, () => Promise<void>][] = [
    ["country", async () => {}],
    ["state", async () => { await press("State"); await select("ovt-state", "FR-IDF"); }],
    ["city", async () => {
      await press("City");
      await select("ovt-city", "Paris");
      await act(() => new Promise((resolve) => setTimeout(resolve, 350)));
      await page.press(page.all("button").filter((one) => one.textContent.startsWith("Paris"))[1]);
    }],
  ];
  it.each(KINDS)("is measured anew, and nothing is said of its size until then: a %s", async (_, choose) => {
    await open("overture");
    await press("Boundaries");
    await select("ovt-country", "FR");
    await choose();
    await press("Buildings");
    expect({ problem: problem(), off: off() }).toEqual({ problem: "Too big to import. Choose a smaller area: up to 5,000 km² at once.", off: [true, true] });

    await select("ovt-release", OLDER);
    await page.settle();
    // The server decides: nothing is refused here, and no number is claimed.
    expect({ line: lineOrNone(), problem: problem(), off: off() }).toEqual({ line: null, problem: "", off: [false, false] });

    boxes[OLDER] = [2, 48, 2.5, 48.5];
    through();
    await page.settle();
    await page.settle();
    expect(lineOrNone()).toMatch(/^2,0\d\d of up to 5,000 km²$/);
    expect(off()).toEqual([false, false]);
    // And back, where it is too big again.
    await select("ovt-release", RELEASE);
    await page.settle();
    expect(problem()).toMatch(/^Too big to import/);
  });

  it("does not take a list it could not read again for the new release's", async () => {
    answers["/api/imports/overture/divisions/countries"] = async (query: URLSearchParams) =>
      query.get("release") === OLDER ? new Response(null, { status: 503 }) : Response.json({ release: RELEASE, countries: [{ code: "FR", name: "France", bbox: BIG }] });
    await open("overture");
    await press("Boundaries");
    await select("ovt-country", "FR");
    await press("Buildings");
    await select("ovt-release", OLDER);
    await page.settle();
    expect({ line: lineOrNone(), off: off() }).toEqual({ line: null, off: [false, false] });
    expect(page.one("[id=\"ovt-country\"]").options.map((one) => one.textContent), "the names stay to choose from").toEqual(["Pick a country", "France"]);
    expect(page.main.textContent).not.toContain("couldn't be loaded");
  });

  it("reads the countries again for another release alone", async () => {
    const read = () => asked.filter(({ path }) => path.startsWith("/api/imports/overture/divisions/countries")).length;
    await open("overture");
    const before = read();
    await page.settle();
    await press("Boundaries");
    expect(read()).toBe(before);
    await select("ovt-release", OLDER);
    through();
    await page.settle();
    expect(read()).toBe(before + 1);
  });
});

describe("a country", () => {
  async function france(theme: string) {
    await open("overture");
    await press("Boundaries");
    await act(async () => page.button(theme).click());
    await act(async () => page.props(page.one("[id=\"ovt-country\"]")).onChange!({ target: { value: "FR" } }));
    // The counts wait for a pause.
    await act(() => new Promise((resolve) => setTimeout(resolve, 700)));
  }

  it("that is too big says so, and is not counted", async () => {
    await france("Buildings");
    expect(problem()).toMatch(/^Too big to import\. Choose a smaller area: up to [\d,]+ km² at once\.$/);
    expect(off()).toEqual([true, true]);
    expect(posts()).toEqual([]);
  });

  it("has no limit for its divisions, as on the server", async () => {
    await france("Divisions");
    expect(line()).toMatch(/^1,\d{3},\d{3} km²$/);
    expect(problem()).toBe("");
    expect(posts().map(({ path }) => path)).toContain("/api/imports/overture/count");
  });
});

describe("a query of one's own", () => {
  async function query(ql: string) {
    await open("osm");
    await press("Buildings");
    await press("Edit query");
    await act(async () => editor.change!(ql));
    await press("Use query");
  }

  it("with the map's area keeps the line, the limit and the area", async () => {
    await query("nwr[leisure=park]({{bbox}});out geom;");
    expect(line()).toMatch(/of up to 10,000 km²$/);
    await move(5);
    expect({ problem: problem(), off: off() }).toEqual({ problem: "Too big to import. Zoom in: up to 10,000 km² at once.", off: [true, true] });
  });

  it("with an area of its own is not held to the map's, which is not sent", async () => {
    await query("nwr[leisure=park](48.8,2.2,48.9,2.4);out geom;");
    await move(3);
    expect({ line: line(), said: said(), problem: problem(), off: off() })
      .toEqual({ line: OWN_AREA, said: OWN_AREA, problem: "", off: [false, false] });
    await press(PREVIEW);
    expect(posts().at(-1)!.body).toEqual({ ql: "nwr[leisure=park](48.8,2.2,48.9,2.4);out geom;", semantics: "intersect" });
  });

  it("with an area of its own works where the map has none", async () => {
    answers["/api/imports/start-area"] = { area: null };
    await open("osm");
    expect({ line: line(), rectangle: rectangle(), off: off() }).toEqual({ line: ZOOM_FIRST, rectangle: false, off: [true, true] });
    await press("Edit query");
    await act(async () => editor.change!("rel(62422);out geom;"));
    await press("Use query");
    expect({ line: line(), rectangle: rectangle(), off: off() }).toEqual({ line: OWN_AREA, rectangle: false, off: [false, false] });
    await press(PREVIEW);
    expect(posts().at(-1)).toEqual({ path: "/api/imports/osm/preview", body: { ql: "rel(62422);out geom;", semantics: "intersect" } });
  });

  it("starts from the chosen tags with the area left open where the map has none", async () => {
    answers["/api/imports/start-area"] = { area: null };
    await open("osm");
    await press("Buildings");
    await press("Edit query");
    expect(editor.value).toContain('  nwr["amenity"="restaurant"]({{bbox}});\n  nwr["building"]({{bbox}});\n');
    // It stands for the map's area, which there has to be first.
    await press("Use query");
    expect({ line: line(), off: off() }).toEqual({ line: ZOOM_FIRST, off: [true, true] });
    await move(10);
    expect(off()).toEqual([false, false]);
    await press(PREVIEW);
    expect(posts().at(-1)!.body).toMatchObject({ ql: expect.stringContaining("{{bbox}}"), bbox: expect.any(Array) });
  });

  it("can be written without a single tag", async () => {
    answers["/api/imports/start-area"] = { area: null };
    await open("osm");
    await press("Remove amenity=restaurant");
    await press("Edit query");
    expect(editor.value).toBe("");
    expect(page.button("Use query").disabled, "nothing is no query").toBe(true);
    await act(async () => editor.change!("rel(62422);out geom;"));
    await press("Use query");
    expect(off()).toEqual([false, false]);
  });

  it("keeps the map's area when only what lies inside it is wanted", async () => {
    await open("osm");
    await press("Entirely inside");
    await press("Buildings");
    await press("Edit query");
    await act(async () => editor.change!("rel(62422);out geom;"));
    await press("Use query");
    expect(line()).toMatch(/of up to 10,000 km²$/);
    expect(await bboxAsked()).toHaveLength(4);
  });
});
