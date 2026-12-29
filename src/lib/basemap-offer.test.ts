import type { Database } from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as metadata from "@/lib/metadata/db";
import { resetSecretKeyCache } from "@/lib/secrets";
import { writeStoredSettings } from "@/lib/settings/store";
import { BUILT_IN_ATTRIBUTION, BUILT_IN_STYLES, SATELLITE_STYLE_URL } from "./basemap";
import {
  autoBasemapUrlForTheme,
  basemapChoices,
  basemapFollowsTheme,
  basemapOverrideAttribution,
  basemapOverrideUrl,
  basemapUrl,
  builtInBasemapUrl,
  drawingBasemaps,
  offeredBasemaps,
  offeredSwitches,
  pictureBasemaps,
  previewBasemaps,
  previewCredit,
  readerBasemapChoices,
  resolveBasemapAttribution,
  resolveBasemapKind,
  resolveBasemapUrl,
} from "./basemap-offer";
import { satelliteBasemap, satelliteStyleDocument } from "./basemap-satellite";
import { BASEMAPS, UNUSABLE_BUILT_IN_HOSTS } from "@/lib/test-support/basemaps";

/**
 * Which basemaps the instance draws and which it offers, read on the server
 * from the deployment's configuration and the store. The drawing list holds
 * every style a map may be on; the offer is that list less what an admin
 * hid. Auto reinterprets null in the builder only: everywhere the server
 * resolves a basemap, null keeps meaning the deployment default, so
 * published output stays viewer-independent.
 */
const TEMPLATE = "https://imagery.example/tiles/{z}/{y}/{x}?key=SEEDED-KEY-0005-QUERY";
const keys = (list: { key: string }[]) => list.map((b) => b.key);
let db: Database;

beforeEach(() => {
  for (const name of ["DEZFIL_BUILT_IN_BASEMAPS_URL", "DEZFIL_BASEMAP_URL", "DEZFIL_BASEMAP_ATTRIBUTION", "DEZFIL_SATELLITE_URL", "DEZFIL_SATELLITE_ATTRIBUTION"]) {
    vi.stubEnv(name, undefined);
  }
  vi.stubEnv("DEZFIL_SECRET_KEY", "5e".repeat(32));
  resetSecretKeyCache();
  db = metadata.open(":memory:");
  vi.spyOn(metadata, "metadataDb").mockReturnValue(db);
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); resetSecretKeyCache(); db.close(); });

const configure = () => {
  vi.stubEnv("DEZFIL_SATELLITE_URL", TEMPLATE);
  vi.stubEnv("DEZFIL_SATELLITE_ATTRIBUTION", "© Imagery Provider");
};

describe("basemap resolution", () => {
  it("resolves null to the deployment default, unchanged", () => {
    expect(basemapOverrideUrl()).toBeNull();
    expect(basemapUrl()).toBe(BASEMAPS[0].url);
    expect(resolveBasemapUrl(null)).toBe(BASEMAPS[0].url);
    expect(resolveBasemapUrl("light")).toBe(BASEMAPS[1].url);
  });

  it("the deployment override wins for null and loses to explicit choices", () => {
    vi.stubEnv("DEZFIL_BASEMAP_URL", "https://tiles.internal/style.json");
    expect(basemapOverrideUrl()).toBe("https://tiles.internal/style.json");
    expect(basemapUrl()).toBe("https://tiles.internal/style.json");
    expect(resolveBasemapUrl(null)).toBe("https://tiles.internal/style.json");
    expect(resolveBasemapUrl("streets")).toBe(BASEMAPS[2].url);
  });

  it("Auto follows the effective theme on a publication, and only a genuine Auto with no override does", () => {
    expect(autoBasemapUrlForTheme("light")).toContain("positron");
    expect(autoBasemapUrlForTheme("dark")).toContain("dark");
    expect(basemapFollowsTheme(null)).toBe(true);
    expect(basemapFollowsTheme("dark")).toBe(false);
    expect(basemapFollowsTheme("satellite")).toBe(false);
    vi.stubEnv("DEZFIL_BASEMAP_URL", "https://tiles.internal/style.json");
    expect(basemapFollowsTheme(null)).toBe(false);
    expect(autoBasemapUrlForTheme("light")).toBe("https://tiles.internal/style.json");
    expect(autoBasemapUrlForTheme("dark")).toBe("https://tiles.internal/style.json");
  });
});

/**
 * The built-in styles come from one place, and everything the server says of
 * them follows it: the lists, the deployment default, a map's own choice and
 * the pair Auto moves between.
 */
describe("the built-in styles on a host of the operator's own", () => {
  const OWN = "https://maps.example/basemaps";
  const everything = () => JSON.stringify([drawingBasemaps(), offeredBasemaps(), basemapChoices(), readerBasemapChoices("tok"), pictureBasemaps(), basemapUrl(),
    ...([null, "dark", "light", "streets", "satellite"] as const).map((key) => resolveBasemapUrl(key)), autoBasemapUrlForTheme("light"), autoBasemapUrlForTheme("dark")]);

  it("are drawn from it everywhere, hidden ones and the deployment default included", () => {
    vi.stubEnv("DEZFIL_BUILT_IN_BASEMAPS_URL", `${OWN}/`);
    writeStoredSettings({ "basemaps.dark": false }, db);
    const at = [["dark", `${OWN}/styles/dark`], ["light", `${OWN}/styles/positron`], ["streets", `${OWN}/styles/liberty`]];
    expect(drawingBasemaps().map((b) => [b.key, b.url])).toEqual(at);
    expect(offeredBasemaps().map((b) => [b.key, b.url])).toEqual(at.slice(1));
    expect(readerBasemapChoices("tok").map((b) => [b.key, b.url])).toEqual(at);
    // Their names, kind and credit are the same wherever they come from.
    expect(drawingBasemaps()).toEqual(BUILT_IN_STYLES.map((style, i) => ({ ...style, url: at[i][1] })));
    // Satellite is not set up: a map on it draws the default, Dark.
    for (const key of [null, "dark", "satellite"] as const) expect(resolveBasemapUrl(key)).toBe(`${OWN}/styles/dark`);
    expect([basemapUrl(), autoBasemapUrlForTheme("light"), autoBasemapUrlForTheme("dark")]).toEqual([`${OWN}/styles/dark`, `${OWN}/styles/positron`, `${OWN}/styles/dark`]);
    expect(pictureBasemaps()).toMatchObject({ defaultUrl: `${OWN}/styles/dark`, overrideUrl: null });
    expect(everything()).not.toContain("openfreemap");
  });

  it("leaves the deployment's own style the default where one is set", () => {
    vi.stubEnv("DEZFIL_BUILT_IN_BASEMAPS_URL", OWN);
    vi.stubEnv("DEZFIL_BASEMAP_URL", "https://tiles.internal/style.json");
    for (const url of [basemapUrl(), resolveBasemapUrl(null), autoBasemapUrlForTheme("light")]) expect(url).toBe("https://tiles.internal/style.json");
    expect(resolveBasemapUrl("dark")).toBe(`${OWN}/styles/dark`);
  });

  it.each(UNUSABLE_BUILT_IN_HOSTS)("have no address at all for %s: they keep their place, name and credit, and nothing stands in", (_, value) => {
    vi.stubEnv("DEZFIL_BUILT_IN_BASEMAPS_URL", value);
    expect(drawingBasemaps()).toEqual(BUILT_IN_STYLES.map((style) => ({ ...style, url: null })));
    expect(keys(offeredBasemaps())).toEqual(["dark", "light", "streets"]);
    expect([basemapUrl(), builtInBasemapUrl("streets"), autoBasemapUrlForTheme("light"), autoBasemapUrlForTheme("dark")]).toEqual([null, null, null, null]);
    expect(basemapFollowsTheme(null)).toBe(true);
    expect(everything()).not.toMatch(/openfreemap|seeded/i);
    vi.stubEnv("DEZFIL_BASEMAP_URL", "https://tiles.internal/style.json");
    // A map's own choice never slides to the deployment's style; Auto and
    // the default are that style, as ever.
    for (const key of ["dark", "light", "streets"] as const) expect(resolveBasemapUrl(key), key).toBeNull();
    for (const key of [null, "satellite"] as const) expect(resolveBasemapUrl(key), String(key)).toBe("https://tiles.internal/style.json");
  });
});

/** What a preview map draws on: a preview has no basemap to follow. */
describe("the style a preview map draws on", () => {
  const OWN_HOST = "https://maps.example", OWN_STYLE = "https://tiles.internal/style.json";
  const HOST_PAIR = { light: `${OWN_HOST}/styles/positron`, dark: `${OWN_HOST}/styles/dark` };
  it.each([
    ["neither is set: the default host's pair", undefined, undefined, { light: BASEMAPS[1].url, dark: BASEMAPS[0].url }],
    ["the deployment's own style is set: that, in both themes", undefined, OWN_STYLE, { light: OWN_STYLE, dark: OWN_STYLE }],
    ["a host is named: that host's pair", OWN_HOST, undefined, HOST_PAIR],
    ["both are set: the host's pair", OWN_HOST, OWN_STYLE, HOST_PAIR],
    ["the host is unusable: nothing", UNUSABLE_BUILT_IN_HOSTS[0][1], undefined, { light: null, dark: null }],
    ["the host is unusable and an own style is set: that style", UNUSABLE_BUILT_IN_HOSTS[0][1], OWN_STYLE, { light: OWN_STYLE, dark: OWN_STYLE }],
  ])("while %s", (_, host, style, pair) => {
    vi.stubEnv("DEZFIL_BUILT_IN_BASEMAPS_URL", host);
    vi.stubEnv("DEZFIL_BASEMAP_URL", style);
    expect(previewBasemaps()).toEqual(pair);
  });

  it.each([
    ["the default host's pair", undefined, undefined, "built-in"],
    ["the deployment's own style", undefined, OWN_STYLE, "own"],
    ["the pair of a host the operator named, beside an own style", OWN_HOST, OWN_STYLE, "built-in"],
    ["the own style, as the host is unusable", UNUSABLE_BUILT_IN_HOSTS[0][1], OWN_STYLE, "own"],
  ])("credits the pictures drawn on it to whoever it is of: %s", (_, host, style, whose) => {
    vi.stubEnv("DEZFIL_BUILT_IN_BASEMAPS_URL", host);
    vi.stubEnv("DEZFIL_BASEMAP_URL", style);
    vi.stubEnv("DEZFIL_BASEMAP_ATTRIBUTION", "© Internal Tiles");
    expect(previewCredit()).toEqual(whose === "own" ? [{ label: "© Internal Tiles" }] : BUILT_IN_ATTRIBUTION);
  });

  it("ignores what an admin offers: hiding a style hides it from the pickers alone", () => {
    writeStoredSettings({ "basemaps.dark": false, "basemaps.light": false }, db);
    expect(previewBasemaps()).toEqual({ light: BASEMAPS[1].url, dark: BASEMAPS[0].url });
  });
});

describe("basemap credit correctness", () => {
  it("links the OpenStreetMap credit to the copyright page", () => {
    for (const key of [null, "dark", "light", "streets"] as const) {
      const osm = resolveBasemapAttribution(key).find((l) => l.label.includes("OpenStreetMap"));
      expect(osm!.href).toBe("https://www.openstreetmap.org/copyright");
    }
  });

  it("credits the configured provider under a deployment override, and claims nothing without one", () => {
    vi.stubEnv("DEZFIL_BASEMAP_URL", "https://tiles.internal/style.json");
    expect(resolveBasemapAttribution(null)).toEqual([]);
    vi.stubEnv("DEZFIL_BASEMAP_ATTRIBUTION", "© Internal Tiles");
    expect(basemapOverrideAttribution().map((l) => l.label)).toEqual(["© Internal Tiles"]);
    expect(resolveBasemapAttribution(null).map((l) => l.label)).toEqual(["© Internal Tiles"]);
    // Explicit choices keep their own credit under an override.
    expect(resolveBasemapAttribution("light")).toBe(BUILT_IN_ATTRIBUTION);
  });
});

/**
 * Imagery is configured, never shipped: an instance supplies a tile template
 * with its own key and the credit that provider requires, by variable or
 * stored by an admin, and only then is there a satellite entry at all.
 */
describe("the configured satellite basemap", () => {
  it("is absent, and resolves to the default, while no template is set", () => {
    expect(satelliteBasemap()).toBeNull();
    expect(satelliteStyleDocument()).toBeNull();
    expect(keys(drawingBasemaps())).toEqual(["dark", "light", "streets"]);
    expect(resolveBasemapUrl("satellite")).toBe(BASEMAPS[0].url);
    expect(resolveBasemapKind("satellite")).toBe("vector");
  });

  it("appears once a variable sets it, with its own credit, and beats the deployment override", () => {
    configure();
    expect(keys(drawingBasemaps())).toEqual(["dark", "light", "streets", "satellite"]);
    expect(satelliteBasemap()).toEqual({ key: "satellite", label: "Satellite", url: SATELLITE_STYLE_URL, kind: "imagery",
      attribution: [{ label: "© Imagery Provider" }] });
    expect(resolveBasemapUrl("satellite")).toBe(SATELLITE_STYLE_URL);
    expect(resolveBasemapKind("satellite")).toBe("imagery");
    expect(resolveBasemapAttribution("satellite")).toEqual([{ label: "© Imagery Provider" }]);
    vi.stubEnv("DEZFIL_BASEMAP_URL", "https://tiles.internal/style.json");
    expect(resolveBasemapUrl("satellite")).toBe(SATELLITE_STYLE_URL);
  });

  it("serves the credit in effect as the style document, its tiles at the instance's own address and never the template", () => {
    configure();
    const style = satelliteStyleDocument() as { version: number; layers: { type: string }[];
      sources: { satellite: { type: string; tiles: string[]; attribution: string } } };
    expect(style.version).toBe(8);
    expect(style.sources.satellite).toMatchObject({ type: "raster", tiles: ["/api/basemaps/satellite/tiles/{z}/{x}/{y}{ratio}"], scheme: "xyz", attribution: "© Imagery Provider" });
    expect(style.layers.map((l) => l.type)).toContain("raster");
    expect(JSON.stringify(style)).not.toContain("imagery.example");
    // Served under another address, the tiles follow that address.
    expect((satelliteStyleDocument("/api/published/T/basemaps/satellite") as { sources: { satellite: { tiles: string[] } } })
      .sources.satellite.tiles).toEqual(["/api/published/T/basemaps/satellite/tiles/{z}/{x}/{y}{ratio}"]);
  });

  it("appears once an admin stores a template, with the stored credit, a set variable winning each", () => {
    writeStoredSettings({ satelliteUrl: TEMPLATE, satelliteAttribution: "© Stored Provider" }, db);
    expect(satelliteBasemap()?.attribution).toEqual([{ label: "© Stored Provider" }]);
    expect((satelliteStyleDocument() as { sources: { satellite: { tiles: string[] } } }).sources.satellite.tiles).toEqual(["/api/basemaps/satellite/tiles/{z}/{x}/{y}{ratio}"]);
    vi.stubEnv("DEZFIL_SATELLITE_ATTRIBUTION", " © Variable Provider ");
    expect(satelliteBasemap()?.attribution).toEqual([{ label: "© Variable Provider" }]);
  });

  it("leaves the drawing list while a stored template is unreadable, and the style document refuses", () => {
    writeStoredSettings({ satelliteUrl: TEMPLATE }, db);
    vi.stubEnv("DEZFIL_SECRET_KEY", "6f".repeat(32));
    resetSecretKeyCache();
    expect(satelliteBasemap()).toBeNull();
    expect(keys(drawingBasemaps())).toEqual(["dark", "light", "streets"]);
    expect(() => satelliteStyleDocument()).toThrow(expect.objectContaining({ code: "service_address_unreadable" }));
  });
});

describe("what a page of map pictures is handed", () => {
  it("holds every style drawn, hidden ones too, Satellite with its credit, and never the tile template", () => {
    configure();
    writeStoredSettings({ "basemaps.satellite": false }, db);
    const handed = pictureBasemaps();
    expect(keys(handed.basemaps)).toEqual(["dark", "light", "streets", "satellite"]);
    expect(handed.basemaps.find((b) => b.key === "satellite")!.attribution).toEqual([{ label: "© Imagery Provider" }]);
    expect(handed).toMatchObject({ defaultUrl: BASEMAPS[0].url, overrideUrl: null, overrideAttribution: [] });
    expect(JSON.stringify(handed)).not.toContain("SEEDED-KEY");
  });

  it("holds the deployment's own style with the credit it configured", () => {
    vi.stubEnv("DEZFIL_BASEMAP_URL", "https://tiles.internal/style.json");
    vi.stubEnv("DEZFIL_BASEMAP_ATTRIBUTION", "© Internal Tiles");
    expect(pictureBasemaps()).toMatchObject({
      defaultUrl: "https://tiles.internal/style.json",
      overrideUrl: "https://tiles.internal/style.json",
      overrideAttribution: [{ label: "© Internal Tiles" }],
    });
  });
});

describe("the offer", () => {
  it("offers every style it draws while nothing is hidden", () => {
    configure();
    expect(offeredSwitches()).toEqual({ dark: true, light: true, streets: true, satellite: true });
    expect(offeredBasemaps()).toEqual(drawingBasemaps());
    expect(basemapChoices().map((b) => [b.key, b.offered])).toEqual([["dark", true], ["light", true], ["streets", true], ["satellite", true]]);
  });

  it("leaves out each hidden style while the drawing list keeps it, marked on the choices", () => {
    configure();
    writeStoredSettings({ "basemaps.streets": false, "basemaps.satellite": false }, db);
    expect(offeredSwitches()).toEqual({ dark: true, light: true, streets: false, satellite: false });
    expect(keys(offeredBasemaps())).toEqual(["dark", "light"]);
    expect(keys(drawingBasemaps())).toEqual(["dark", "light", "streets", "satellite"]);
    expect(basemapChoices().map((b) => [b.key, b.offered])).toEqual([["dark", true], ["light", true], ["streets", false], ["satellite", false]]);
    // A map on a hidden style is still drawn on it, with its own kind and credit.
    expect(resolveBasemapUrl("streets")).toBe(BASEMAPS[2].url);
    expect(resolveBasemapUrl("satellite")).toBe(SATELLITE_STYLE_URL);
    expect(resolveBasemapKind("satellite")).toBe("imagery");
    expect(resolveBasemapAttribution("satellite")).toEqual([{ label: "© Imagery Provider" }]);
  });

  it("does not offer Satellite while no template is set, its switch on or not", () => {
    expect(offeredSwitches().satellite).toBe(true);
    expect(keys(offeredBasemaps())).toEqual(["dark", "light", "streets"]);
  });
});
