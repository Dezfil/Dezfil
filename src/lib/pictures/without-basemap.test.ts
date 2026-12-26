import { isolatePictureData } from "@/lib/test-support/picture-data";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { BasemapKey } from "@/lib/basemap";
import { createMap } from "@/lib/map-service";
import { copyThumbnail, servedThumbnails } from "@/lib/map-thumbnails";
import { closeMetadataDb, metadataDb } from "@/lib/metadata/db";
import { updateMapFields } from "@/lib/metadata/maps";
import { NO_INPUTS } from "@/lib/query/evaluation-inputs";
import { testAccountScope } from "@/lib/test-support/accounts";
import { UNUSABLE_BUILT_IN_HOSTS } from "@/lib/test-support/basemaps";
import { asFirstRecipe, publishedManifest, sizedPicture } from "@/lib/test-support/picture-sizes";
import { rememberBindings } from "./bindings";
import { pictureTarget, publishPicture } from "./publication";
import { PictureService } from "./service";
import { getPictureState } from "./state";

/**
 * A map on a built-in style has no basemap to be pictured on while the host
 * the operator names for those styles is one the server cannot use. Its data
 * alone would be a wrong picture of it, so none is drawn, whoever asks: the
 * picture it has stays served, its request waits, and nothing counts as a
 * failure.
 */
isolatePictureData();
const scope = testAccountScope();
const OWN_STYLE = "https://styles.example/own.json";
const unusable = () => vi.stubEnv("DEZFIL_BUILT_IN_BASEMAPS_URL", UNUSABLE_BUILT_IN_HOSTS[0][1]);

beforeEach(() => {
  vi.stubEnv("DEZFIL_BASEMAP_URL", undefined);
  vi.stubEnv("DEZFIL_BUILT_IN_BASEMAPS_URL", undefined);
  metadataDb().exec("DELETE FROM maps");
});
afterEach(() => vi.unstubAllEnvs());
afterAll(closeMetadataDb);

/** A service on a clock of its own, that notes every render it starts. */
function pictures() {
  let now = Date.now();
  const launches: string[] = [];
  const service = new PictureService({ baseUrl: "http://fixture.test", now: () => now, available: () => true, run: async (state) => {
    launches.push(state.mapId);
    const target = pictureTarget(scope, state.mapId);
    await publishPicture(scope, target, state.requestedGeneration,
      { light: sizedPicture("light"), ...(target.basemaps.dark ? { dark: sizedPicture("dark") } : {}) }, NO_INPUTS);
  } });
  /** Long enough for every wait of the queue, those after failures included. */
  const settle = async () => {
    for (let i = 0; i < 4; i += 1) { now += 3_600_000; await service.tick(); await service.drain(); }
  };
  return { service, launches, settle };
}

function mapOn(name: string, basemap: BasemapKey | null) {
  const map = createMap(scope, name);
  updateMapFields(map.id, { basemap });
  return map;
}

/** A map with a picture, drawn while the built-in styles had their host. */
async function pictured(basemap: BasemapKey | null) {
  const map = mapOn("Pictured", basemap);
  const { service, settle, launches } = pictures();
  await service.request(map.id); await settle();
  expect(launches).toEqual([map.id]);
  expect(getPictureState(map.id)).toMatchObject({ state: "current", publishedGeneration: 1 });
  return { id: map.id, picture: publishedManifest(map.id) };
}

const ROADS: [string, (service: PictureService, id: string) => Promise<unknown>][] = [
  ["the look at start and each hour", (service) => service.look()],
  ["an edit", (service, id) => { updateMapFields(id, { basemap: "streets" }); return service.request(id); }],
  ["a person's refresh", (service, id) => service.refresh(id)],
];

describe("a map whose basemap has no address", () => {
  for (const basemap of ["dark", null] as const) {
    it.each(ROADS)(`draws no picture for %s, on ${basemap ?? "Auto"}, and keeps the one it has`, async (_, ask) => {
      const { id, picture } = await pictured(basemap);
      unusable();
      const { service, launches, settle } = pictures();
      await ask(service, id); await settle();
      expect(launches).toEqual([]);
      expect(getPictureState(id)).toMatchObject({ state: "waiting", attemptCount: 0, publishedGeneration: 1 });
      expect(publishedManifest(id)).toEqual(picture);
      expect((await servedThumbnails(scope, [id])).has(id)).toBe(true);
    });
  }

  it("draws none for a change of its data, though the change asks for one", async () => {
    const { id, picture } = await pictured("dark");
    unusable();
    const { service, launches, settle } = pictures();
    await service.look();
    const asked = getPictureState(id)!.requestedGeneration;
    // What the map read last time is another dataset's data now.
    rememberBindings(id, { catalogue: true, datasets: [] });
    service.dataChanged("some-dataset"); await settle();
    expect(getPictureState(id)).toMatchObject({ requestedGeneration: asked + 1, state: "waiting", attemptCount: 0 });
    expect(launches).toEqual([]);
    expect(publishedManifest(id)).toEqual(picture);
  });

  it("adopts a template copy's pictures and draws none of its own, those of an earlier recipe included", async () => {
    for (const earlier of [false, true]) {
      vi.stubEnv("DEZFIL_BUILT_IN_BASEMAPS_URL", undefined);
      const source = await pictured("dark");
      if (earlier) asFirstRecipe(source.id);
      unusable();
      const copy = mapOn("Copy", "dark");
      await copyThumbnail(scope, source.id, copy.id);
      const held = publishedManifest(copy.id);
      const { service, launches, settle } = pictures();
      await service.adopt(copy.id); await settle();
      expect(launches).toEqual([]);
      // The remake an earlier recipe asks for waits with everything else.
      expect(getPictureState(copy.id)).toMatchObject({ state: earlier ? "waiting" : "current", producer: "inherited", attemptCount: 0 });
      expect(publishedManifest(copy.id)).toEqual(held);
    }
  });

  it("answers a refresh with the picture's standing and counts no failure, however often it is asked", async () => {
    const { id } = await pictured("dark");
    unusable();
    const { service, launches, settle } = pictures();
    await service.look();
    const standing = getPictureState(id)!;
    for (let i = 0; i < 3; i += 1) { expect(await service.refresh(id)).toEqual(standing); await settle(); }
    expect(launches).toEqual([]);
    expect(getPictureState(id)).toEqual(standing);
  });

  it("asks for a new picture once the address is there again", async () => {
    const { id } = await pictured("dark");
    unusable();
    const broken = pictures(); await broken.service.look(); await broken.settle();
    vi.stubEnv("DEZFIL_BUILT_IN_BASEMAPS_URL", "https://maps.example");
    const mended = pictures(); await mended.service.look(); await mended.settle();
    expect(mended.launches).toEqual([id]);
    expect(getPictureState(id)).toMatchObject({ state: "current", publishedGeneration: 3 });
    expect((await servedThumbnails(scope, [id])).get(id)).toMatchObject({ url: "https://maps.example/styles/dark" });
  });

  it("is asked for once more for each address the host moves to, and not for the same one written another way", async () => {
    for (const basemap of ["dark", null] as const) {
      vi.stubEnv("DEZFIL_BUILT_IN_BASEMAPS_URL", undefined);
      metadataDb().exec("DELETE FROM maps");
      const { id } = await pictured(basemap);
      const drawnAt = async (host: string | undefined) => {
        vi.stubEnv("DEZFIL_BUILT_IN_BASEMAPS_URL", host);
        const { service, launches, settle } = pictures();
        await service.look(); await settle();
        return [launches.length, (await servedThumbnails(scope, [id])).get(id)?.url];
      };
      const style = basemap === null ? "positron" : "dark";
      expect(await drawnAt("https://maps.example")).toEqual([1, `https://maps.example/styles/${style}`]);
      expect(await drawnAt("https://maps.example/")).toEqual([0, `https://maps.example/styles/${style}`]);
      expect(await drawnAt("https://maps.example/two")).toEqual([1, `https://maps.example/two/styles/${style}`]);
      expect(await drawnAt(undefined)).toEqual([1, `https://tiles.openfreemap.org/styles/${style}`]);
    }
  });

  it("is no map on a style of its own, or on Auto where the deployment sets its own style", async () => {
    unusable();
    vi.stubEnv("DEZFIL_BASEMAP_URL", OWN_STYLE);
    const own = mapOn("Own style", "dark"), auto = mapOn("Auto", null), dark = mapOn("Dark", "dark");
    updateMapFields(own.id, { customBasemap: { url: "https://styles.example/map.json", name: "Map", attribution: [] } });
    const { service, launches, settle } = pictures();
    for (const map of [own, auto, dark]) await service.request(map.id);
    await settle();
    expect([...launches].sort()).toEqual([own.id, auto.id].sort());
    expect(getPictureState(dark.id)).toMatchObject({ state: "waiting", attemptCount: 0, publishedGeneration: 0 });
  });

  it("keeps no picture as drawn on it", async () => {
    const { id, picture } = await pictured("dark");
    unusable();
    const { service } = pictures();
    const state = await service.request(id);
    await expect(publishPicture(scope, pictureTarget(scope, id), state.requestedGeneration, { light: sizedPicture("bare") }, NO_INPUTS))
      .rejects.toThrow("The picture render was incomplete.");
    expect(publishedManifest(id)).toEqual(picture);
  });
});
