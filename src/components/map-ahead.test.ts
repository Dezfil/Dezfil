import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Layer, MapWithLayers } from "@/lib/metadata/maps";
import { closePrivateState, openPrivateState } from "./auth/private-state";
import { AHEAD_MS, callOffAhead, forgetReadings, openReading, opensWith, readAhead, readingForCopy, seedsForCopy } from "./map-ahead";

/**
 * A template's map read before it is opened: the page that opens takes the
 * same reading and asks for nothing twice, another template that is wanted
 * ends one nobody opened, and nothing outlives the account or its minute. And
 * what a copy of it opens with.
 */

vi.mock("./map/map-code", () => ({ loadMapCode: vi.fn(async () => {}) }));

const layer = (id: string, more: Partial<Layer> = {}) => ({
  id, name: id.split(".").at(-1), sql: "SELECT 1", viz: { type: "points" }, filters: [], createdAt: "2026-01-05", updatedAt: "2026-01-05", ...more,
}) as unknown as Layer;
const map = (id: string, layers: Layer[]) => ({ id, name: id, layers }) as unknown as MapWithLayers;
const QUAKES = map("quakes", [layer("quakes.small"), layer("quakes.big")]);
const STORMS = map("storms", [layer("storms.tracks")]);
const answer = (layerId: string, more = {}) => ({ layerId, ok: true, mode: "inline", geojson: { type: "FeatureCollection", features: [] }, featureCount: 0, ...more });

let asked: { path: string; signal: AbortSignal | null }[];
/** Answers held back by the test, by their path. */
let held: Map<string, (response: Response) => void>;
let respond: (path: string) => Response;
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  asked = [];
  held = new Map();
  respond = (path) => {
    for (const one of [QUAKES, STORMS]) if (path === `/api/maps/${one.id}`) return Response.json(one);
    return Response.json(answer(path.split("/")[3]));
  };
  vi.stubGlobal("navigator", {});
  vi.stubGlobal("fetch", vi.fn((path: string, init: RequestInit = {}) => {
    asked.push({ path, signal: init.signal ?? null });
    return new Promise<Response>((resolve, reject) => {
      init.signal?.addEventListener("abort", () => reject(new DOMException("Ended.", "AbortError")));
      if (held.has(path)) held.set(path, resolve); else resolve(respond(path));
    });
  }));
});
afterEach(() => {
  forgetReadings();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});
const flush = async () => { for (let i = 0; i < 6; i++) await new Promise((resolve) => setImmediate(resolve)); };
const paths = () => asked.map((one) => one.path);
const QUAKES_READ = ["/api/maps/quakes", "/api/layers/quakes.small/render", "/api/layers/quakes.big/render"];

describe("a template's map read ahead", () => {
  it("is what the page that opens shows, and nothing is asked for twice", async () => {
    readAhead("quakes");
    readAhead("quakes");
    await flush();
    const reading = openReading("quakes");
    const data = await reading.data;
    expect(data.map.name).toBe("quakes");
    expect(Object.keys(data.answers.here)).toEqual(["quakes.small", "quakes.big"]);
    expect(paths()).toEqual(QUAKES_READ);
    reading.release();
  });

  it("is taken over on its way, too", async () => {
    held.set("/api/layers/quakes.big/render", () => {});
    readAhead("quakes");
    await flush();
    const { data } = openReading("quakes");
    const { answers } = await data;
    expect(Object.keys(answers.here)).toEqual(["quakes.small"]);
    held.get("/api/layers/quakes.big/render")!(Response.json(answer("quakes.big")));
    expect(Object.keys(await answers.all())).toEqual(["quakes.small", "quakes.big"]);
    expect(paths()).toEqual(QUAKES_READ);
  });

  it("ends when another one is wanted and nobody has opened it", async () => {
    held.set("/api/layers/quakes.big/render", () => {});
    readAhead("quakes");
    await flush();
    readAhead("storms");
    await flush();
    expect(asked.filter((one) => one.path.includes("quakes")).every((one) => one.signal!.aborted)).toBe(true);
    expect(asked.filter((one) => one.path.includes("storms")).some((one) => one.signal!.aborted)).toBe(false);
  });

  it("goes on for the page that shows it, whatever is pointed at next", async () => {
    held.set("/api/layers/quakes.big/render", () => {});
    const reading = openReading("quakes");
    await flush();
    readAhead("storms");
    expect(asked[0].signal!.aborted).toBe(false);
    reading.release();
    expect(asked[0].signal!.aborted).toBe(true);
  });

  it("stays a minute after it was last wanted, and no longer", async () => {
    readAhead("quakes");
    await flush();
    vi.advanceTimersByTime(AHEAD_MS - 1);
    openReading("quakes").release();
    vi.advanceTimersByTime(AHEAD_MS - 1);
    expect(paths()).toEqual(QUAKES_READ);
    openReading("quakes").release();
    expect(paths()).toEqual(QUAKES_READ);
    vi.advanceTimersByTime(AHEAD_MS);
    openReading("quakes").release();
    await flush();
    expect(paths()).toEqual([...QUAKES_READ, ...QUAKES_READ]);
  });

  it("does not run out while a page shows it", async () => {
    const reading = openReading("quakes");
    await flush();
    vi.advanceTimersByTime(AHEAD_MS * 3);
    expect(readingForCopy("quakes")!.here()).not.toBeNull();
    expect(paths()).toEqual(QUAKES_READ);
    reading.release();
  });

  it("is asked for anew where the map, or one of its layers, failed before anybody saw it", async () => {
    const whole = respond;
    for (const broken of ["/api/maps/quakes", "/api/layers/quakes.big/render"]) {
      asked = [];
      respond = (path) => path === broken ? Response.json({ error: { code: "internal", message: "No." } }, { status: 500 }) : whole(path);
      readAhead("quakes");
      await flush();
      const before = paths().length;
      respond = whole;
      const { answers } = await openReading("quakes").data;
      expect((await answers.all())["quakes.big"].ok, broken).toBe(true);
      expect(paths().slice(before)).toEqual(QUAKES_READ);
      forgetReadings();
    }
  });

  it("is asked for anew by the next who opens it where a layer failed while it was open", async () => {
    const whole = respond;
    respond = (path) => path === "/api/layers/quakes.big/render" ? Response.json({ error: { code: "busy", message: "No." } }, { status: 503 }) : whole(path);
    const page = openReading("quakes"), { answers } = await page.data;
    expect((await answers.all())["quakes.big"].ok).toBe(false);
    respond = whole;
    const beside = openReading("quakes");
    expect(beside.here()).not.toBeNull();
    page.release(); beside.release();
    const again = openReading("quakes");
    expect((await (await again.data).answers.all())["quakes.big"].ok).toBe(true);
    again.release();
  });

  it("is not begun where the person saves data; what they open is read all the same", async () => {
    vi.stubGlobal("navigator", { connection: { saveData: true } });
    readAhead("quakes");
    expect(readingForCopy("quakes")).toBeNull();
    expect(paths()).toEqual([]);
    await openReading("quakes").data;
    expect(readingForCopy("quakes")).not.toBeNull();
    expect(paths()).toEqual(QUAKES_READ);
  });

  it("is called off where the press was none, unless it is open", async () => {
    readAhead("quakes");
    callOffAhead("storms");
    expect(asked[0].signal!.aborted).toBe(false);
    callOffAhead("quakes");
    expect(asked[0].signal!.aborted).toBe(true);
    asked = [];
    openReading("quakes");
    callOffAhead("quakes");
    expect(asked[0].signal!.aborted).toBe(false);
  });

  it("goes with the account, and nothing is read ahead after it", async () => {
    vi.stubGlobal("localStorage", undefined);
    vi.stubGlobal("sessionStorage", undefined);
    held.set("/api/layers/quakes.big/render", () => {});
    readAhead("quakes");
    await flush();
    closePrivateState();
    expect(asked.every((one) => one.signal!.aborted)).toBe(true);
    asked = [];
    readAhead("quakes");
    expect(paths()).toEqual([]);
    openPrivateState("account-2");
    readAhead("quakes");
    expect(paths()).toEqual(["/api/maps/quakes"]);
  });
});

describe("a copy just made", () => {
  const copied = (more: Partial<Layer>[] = [{}, {}]) =>
    map("copy-1", more.map((one, i) => layer(["a", "b"][i] ?? "c", { name: ["small", "big"][i] ?? "more", sql: "SELECT 2", ...one })));
  async function made() {
    const reading = readingForCopy("quakes")!;
    await flush();
    opensWith("copy-1", reading);
    reading.release();
    asked = [];
  }

  it("opens with its template's layers under its own ids, in their order, once", async () => {
    await made();
    const seeds = seedsForCopy(copied())!;
    expect(await Promise.all(Object.values(seeds))).toEqual([answer("a"), answer("b")]);
    expect(Object.keys(seeds)).toEqual(["a", "b"]);
    expect(paths()).toEqual([]);
    expect(seedsForCopy(copied())).toBeUndefined();
  });

  it("waits for a layer still on its way, and does not lose it to the next template", async () => {
    held.set("/api/layers/quakes.big/render", () => {});
    await made();
    const seeds = seedsForCopy(copied())!;
    readAhead("storms");
    held.get("/api/layers/quakes.big/render")!(Response.json(answer("quakes.big", { featureCount: 7 })));
    expect(await seeds.b).toEqual(answer("b", { featureCount: 7 }));
    expect(paths().filter((path) => path.includes("/layers/b"))).toEqual([]);
  });

  it.each([
    ["a layer more", [{}, {}, {}]], ["a layer less", [{}]], ["another name", [{}, { name: "other" }]],
    ["another type", [{}, { viz: { type: "heatmap" } as never }]], ["another filter", [{ filters: [{ field: "mag" }] as never }, {}]],
    ["a layer saved since", [{}, { updatedAt: "2026-01-06" }]],
  ] as [string, Partial<Layer>[]][])("loads as any map where it has %s", async (_, layers) => {
    await made();
    expect(seedsForCopy(copied(layers))).toBeUndefined();
  });

  it("loads as any map where the map itself was saved since", async () => {
    await made();
    expect(seedsForCopy({ ...copied(), createdAt: "2026-01-05", updatedAt: "2026-01-06" })).toBeUndefined();
  });

  it("asks for a layer of its own where the template's is drawn from tiles or failed", async () => {
    respond = (path) => path === "/api/maps/quakes" ? Response.json(QUAKES)
      : path.includes("quakes.small") ? Response.json(answer("quakes.small", { mode: "tiled", geojson: undefined, tiles: { state: "ready", url: "/api/layers/quakes.small/tiles" } }))
      : path.includes("quakes.big") ? Response.json({ layerId: "quakes.big", ok: false, error: { code: "timeout", message: "No." } })
      : Response.json(answer(path.split("/")[3], { featureCount: 1 }));
    const page = openReading("quakes");
    await made();
    const seeds = seedsForCopy(copied())!;
    expect(await Promise.all(Object.values(seeds))).toEqual([answer("a", { featureCount: 1 }), answer("b", { featureCount: 1 })]);
    expect(paths().sort()).toEqual(["/api/layers/a/render", "/api/layers/b/render"]);
    page.release();
  });

  it("leaves any other map alone, and is gone after a minute", async () => {
    await made();
    expect(seedsForCopy(map("another", copied().layers))).toBeUndefined();
    vi.advanceTimersByTime(AHEAD_MS);
    expect(seedsForCopy(copied())).toBeUndefined();
  });
});
