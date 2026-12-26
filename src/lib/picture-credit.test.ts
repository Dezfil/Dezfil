import { describe, expect, it } from "vitest";
import { SATELLITE_STYLE_URL, type BasemapStyle } from "./basemap";
import { picturesCredit, type PictureBasemaps, type PicturedMap } from "./picture-credit";
import { BASEMAPS, BUILT_IN_PICTURE_BASEMAPS } from "@/lib/test-support/basemaps";

/**
 * What one line for a page of map pictures names: the credit of each
 * basemap the pictures were drawn on, once each, in an order that does not
 * follow the page's own sort. A map with no picture shows chart paper and
 * credits nothing. The expected words are written here, never read from
 * the module under test.
 */

const OMT = { label: "© OpenMapTiles", href: "https://openmaptiles.org" };
const OSM = { label: "© OpenStreetMap", href: "https://www.openstreetmap.org/copyright" };
const SATELLITE: BasemapStyle = {
  key: "satellite", label: "Satellite", url: SATELLITE_STYLE_URL, kind: "imagery",
  attribution: [{ label: "© Imagery Provider" }],
};
const WITH_SATELLITE: PictureBasemaps = { ...BUILT_IN_PICTURE_BASEMAPS, basemaps: [...BASEMAPS, SATELLITE] };

const pictured = (basemap: PicturedMap["basemap"], customBasemap: PicturedMap["customBasemap"] = null): PicturedMap =>
  ({ basemap, customBasemap, hasThumbnail: true });
const chartPaper = (basemap: PicturedMap["basemap"] = null): PicturedMap =>
  ({ basemap, customBasemap: null, hasThumbnail: false });
const library = (url: string, ...labels: string[]): PicturedMap["customBasemap"] =>
  ({ url, name: null, attribution: labels.map((label) => ({ label })) });

const named = (maps: PicturedMap[], instance: PictureBasemaps = WITH_SATELLITE) =>
  picturesCredit(maps, instance, "light");

describe("the line for a page of map pictures", () => {
  it("names the built-in credit once for any number of maps on the built-in styles, Auto among them", () => {
    expect(named([pictured(null), pictured("dark"), pictured("light"), pictured("streets")])).toEqual([OMT, OSM]);
  });

  it("names the built-in credit, then Satellite's configured one", () => {
    expect(named([pictured("satellite"), pictured(null)])).toEqual([OMT, OSM, { label: "© Imagery Provider" }]);
  });

  it("names a library or a single map's style by its saved credit, a shared line once", () => {
    const own = library("https://styles.example/harbour.json", "© Harbour Tiles", "© OpenMapTiles");
    expect(named([pictured("streets", own)])).toEqual([{ label: "© Harbour Tiles" }, { label: "© OpenMapTiles" }]);
    expect(named([pictured(null), pictured("streets", own)]).map((line) => line.label))
      .toEqual(["© OpenMapTiles", "© OpenStreetMap", "© Harbour Tiles"]);
  });

  it("names nothing for maps on chart paper, whatever basemap they would be drawn on", () => {
    expect(named([chartPaper(), chartPaper("satellite"), chartPaper("dark")])).toEqual([]);
    expect(named([])).toEqual([]);
    expect(named([chartPaper("satellite"), pictured("dark")])).toEqual([OMT, OSM]);
  });

  it("keeps one order whatever order the page lists its maps in", () => {
    const a = library("https://a.example/style.json", "© Alder Maps");
    const z = library("https://z.example/style.json", "© Zephyr Maps");
    const maps = [pictured("streets", z), pictured("satellite"), pictured("dark"), pictured(null, a)];
    const expected = ["© OpenMapTiles", "© OpenStreetMap", "© Imagery Provider", "© Alder Maps", "© Zephyr Maps"];
    expect(named(maps).map((line) => line.label)).toEqual(expected);
    expect(named([...maps].reverse()).map((line) => line.label)).toEqual(expected);
  });

  it("credits a picture by the basemap recorded with it, and one saved before pictures recorded it by its map's basemap now", () => {
    const drawnOnA = { url: SATELLITE_STYLE_URL, kind: "imagery" as const, custom: false, attribution: [{ label: "© Provider A" }] };
    expect(named([{ ...pictured("dark"), thumbnailBasemap: drawnOnA }])).toEqual([{ label: "© Provider A" }]);
    expect(named([{ ...pictured("satellite"), thumbnailBasemap: null }])).toEqual([{ label: "© Imagery Provider" }]);
    // In the one order: the built-in styles, then the imagery.
    expect(named([{ ...pictured("dark"), thumbnailBasemap: drawnOnA }, pictured(null)]).map((line) => line.label))
      .toEqual(["© OpenMapTiles", "© OpenStreetMap", "© Provider A"]);
  });

  it("credits an Auto map under the deployment's own style with the credit that style configured, and nothing without one", () => {
    const pinned: PictureBasemaps = { ...WITH_SATELLITE, overrideUrl: "https://tiles.internal/style.json", overrideAttribution: [{ label: "© Internal Tiles" }] };
    expect(named([pictured(null), pictured("light")], pinned).map((line) => line.label))
      .toEqual(["© OpenMapTiles", "© OpenStreetMap", "© Internal Tiles"]);
    expect(named([pictured(null)], { ...pinned, overrideAttribution: [] })).toEqual([]);
  });

  it("stands a built-in style's credit first wherever it was drawn from: the host in force, the default host, or no host now", () => {
    // The deployment's own style sorts before either host by its address.
    const own: PictureBasemaps = { ...WITH_SATELLITE, overrideUrl: "https://a.internal/style.json", overrideAttribution: [{ label: "© Internal Tiles" }],
      basemaps: [...BASEMAPS.map((b) => ({ ...b, url: `https://maps.example/${b.key}` })), SATELLITE] };
    const nowhere = { ...own, basemaps: [...BASEMAPS.map((b) => ({ ...b, url: null })), SATELLITE] };
    const internal = { ...pictured(null), thumbnailBasemap: { url: "https://a.internal/style.json", kind: "vector" as const, custom: false, attribution: own.overrideAttribution } };
    const drawnAt = (url: string) => ({ ...pictured("dark"), thumbnailBasemap: { url, kind: "vector" as const, custom: false, attribution: [OMT, OSM] } });
    for (const [picture, instance] of [
      [drawnAt("https://maps.example/dark"), own], [drawnAt(BASEMAPS[0].url), own], [drawnAt(BASEMAPS[0].url), nowhere],
      // With no record, the map's basemap now: on the host in force, or nowhere.
      [pictured("dark"), own], [pictured("dark"), nowhere],
    ] as const) {
      expect(named([internal, pictured("satellite"), picture], instance).map((line) => line.label))
        .toEqual(["© OpenMapTiles", "© OpenStreetMap", "© Imagery Provider", "© Internal Tiles"]);
    }
  });
});
