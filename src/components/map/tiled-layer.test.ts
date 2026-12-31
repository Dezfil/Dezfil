import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { WebMercatorViewport } from "@deck.gl/core";
import { MVTLayer } from "@deck.gl/geo-layers";
import { describe, expect, it } from "vitest";

import type { LiveDim } from "@/lib/live-filters";
import { defaultStyle } from "@/lib/style/defaults";
import type { LiveWindowing } from "./text-sublayer";
// eslint-disable-next-line @typescript-eslint/ban-ts-comment
// @ts-ignore — plain-JS image check, no declaration file on purpose.
import { MVT_WORKER_IMAGE_PATH } from "../../../scripts/check-image-inventory.mjs";
import {
  createTiledLayer,
  LOADERS_GL_MVT_VERSION,
  MVT_WORKER_URL,
} from "./tiled-layer";

const ROOT = fileURLToPath(new URL("../../../", import.meta.url));
const WORKER = join(ROOT, "public", MVT_WORKER_URL.slice(1));
const UPSTREAM_WORKER = join(
  ROOT,
  "node_modules",
  "@loaders.gl",
  "mvt",
  "dist",
  "mvt-worker.js",
);

describe("application-owned MVT worker", () => {
  it("pins the asset to the installed parser version and exact upstream bundle", () => {
    const packageMetadata = JSON.parse(
      readFileSync(
        join(ROOT, "node_modules", "@loaders.gl", "mvt", "package.json"),
        "utf8",
      ),
    ) as { version: string };
    const packageLock = JSON.parse(
      readFileSync(join(ROOT, "package-lock.json"), "utf8"),
    ) as { packages: Record<string, { version?: string }> };
    const vendored = readFileSync(WORKER, "utf8");
    const upstream = readFileSync(UPSTREAM_WORKER, "utf8");
    const upstreamStart = vendored.indexOf('"use strict";');

    expect(packageMetadata.version).toBe(LOADERS_GL_MVT_VERSION);
    expect(
      packageLock.packages["node_modules/@loaders.gl/mvt"].version,
    ).toBe(LOADERS_GL_MVT_VERSION);
    expect(MVT_WORKER_URL).toContain(LOADERS_GL_MVT_VERSION);
    expect(MVT_WORKER_IMAGE_PATH).toBe(`/app/public${MVT_WORKER_URL}`);
    expect(upstreamStart).toBeGreaterThan(0);
    expect(vendored.slice(upstreamStart)).toBe(upstream);
  });

  it("resolves every loaders.gl package in the lockfile to the worker's version", () => {
    const packageLock = JSON.parse(
      readFileSync(join(ROOT, "package-lock.json"), "utf8"),
    ) as { packages: Record<string, { version?: string }> };
    const stray = Object.entries(packageLock.packages)
      .filter(([path]) => /(^|\/)node_modules\/@loaders\.gl\/[^/]+$/.test(path))
      .filter(([, entry]) => entry.version !== LOADERS_GL_MVT_VERSION)
      .map(([path, entry]) => `${path} ${entry.version}`);

    expect(stray).toEqual([]);
  });

  it("carries the upstream notice and every bundled third-party attribution", () => {
    const worker = readFileSync(WORKER, "utf8");
    const notice = readFileSync(join(ROOT, "NOTICE"), "utf8");

    expect(worker.slice(0, worker.indexOf('"use strict";'))).toContain(
      "SPDX-License-Identifier: MIT",
    );
    expect(worker.slice(0, worker.indexOf('"use strict";'))).toContain(
      "Copyright (c) vis.gl contributors",
    );
    expect(worker.slice(0, worker.indexOf('"use strict";'))).toContain(
      "Copyright (c) 2015 Uber Technologies, Inc.",
    );
    expect(notice).toContain("Copyright (c) 2015 Uber Technologies, Inc.");
    for (const attribution of [
      "loaders.gl MVT parser worker",
      "@math.gl/polygon",
      "@probe.gl/env",
      "@probe.gl/log",
      "Mapbox earcut",
      "pbf",
      "vector-tile-js",
      "ieee754",
    ]) {
      expect(notice).toContain(attribution);
    }
  });

  it("uses an application-origin URL instead of a public worker host", () => {
    const application = new URL("https://dezfil.invalid/maps/example");
    const worker = new URL(MVT_WORKER_URL, application);

    expect(MVT_WORKER_URL.startsWith("/workers/")).toBe(true);
    expect(worker.origin).toBe(application.origin);
    expect(worker.hostname).toBe("dezfil.invalid");
  });
});

describe("the attribution ledger", () => {
  it("keeps the credits the borrowed palettes require", () => {
    const notice = readFileSync(join(ROOT, "NOTICE"), "utf8");

    for (const attribution of [
      "CARTO Colors (CC-BY 4.0",
      "kepler.gl (MIT, © Uber Technologies / OpenJS Foundation)",
      "matplotlib colormaps (CC0",
      "Turbo colormap (Apache-2.0",
      "Scientific colour maps (MIT",
      "ColorBrewer (Apache-2.0",
    ]) {
      expect(notice).toContain(attribution);
    }
  });
});

describe("createTiledLayer", () => {
  const tiled = {
    id: "neighborhoods",
    style: defaultStyle("POLYGON"),
    viz: { type: "points" } as const,
    tiles: {
      url: "/api/layers/neighborhoods/tiles/{z}/{x}/{y}",
      minZoom: 2,
      maxZoom: 14,
    },
  };

  it("keeps parsing on the MVT worker while replacing the CDN fallback", () => {
    const result = createTiledLayer(tiled, {
      interactive: true,
      markScale: 1,
      labelTone: "light",
    }) as MVTLayer;
    const props = result.props as typeof result.props & {
      loaders: Array<{
        id: string;
        version: string;
        worker: boolean;
        parse?: unknown;
      }>;
      loadOptions: {
        core: { worker: boolean };
        mvt: { workerUrl: string };
      };
    };

    expect(result).toBeInstanceOf(MVTLayer);
    expect(props.id).toBe("neighborhoods:mvt");
    expect(props.data).toBe(tiled.tiles.url);
    expect(props.minZoom).toBe(2);
    expect(props.maxZoom).toBe(14);
    expect(props.binary).toBe(false);
    expect(props.pickable).toBe(true);
    expect(props.loadOptions).toEqual({
      core: { worker: true },
      mvt: { workerUrl: MVT_WORKER_URL },
    });
    expect(props.loaders[0]).toMatchObject({
      id: "mvt",
      version: LOADERS_GL_MVT_VERSION,
      worker: true,
    });
    // MVTLayer deliberately selects MVTWorkerLoader: it has no main-thread
    // parser to fall back to, so this assertion catches worker theater.
    expect(props.loaders[0].parse).toBeUndefined();
    expect(JSON.stringify(props.loadOptions)).not.toContain("unpkg.com");
  });

  it("preserves windowing, extrusion and tiled-label construction", () => {
    const filter = {};
    const getFilterValue = () => [1];
    const windowing: LiveWindowing = {
      dims: [],
      trigger: "range:year",
      props: {
        extensions: [filter],
        filterRange: [[2000, 2020]],
        getFilterValue,
      },
    };
    const result = createTiledLayer(
      {
        ...tiled,
        style: {
          ...tiled.style,
          heightBy: {
            attribute: "height",
            domain: [0, 100],
            range: [0, 1_000],
          },
          label: {
            attribute: "name",
            size: 12,
            color: { r: 255, g: 255, b: 255, a: 1 },
            haloWidth: 1,
            haloColor: { r: 12, g: 16, b: 24, a: 0.8 },
          },
        },
      },
      { interactive: false, markScale: 2, windowing, labelTone: "light" },
    ) as MVTLayer;
    const props = result.props as typeof result.props & {
      extensions: unknown[];
      filterRange: number[][];
      getFilterValue: typeof getFilterValue;
      renderSubLayers: unknown;
      updateTriggers: Record<string, unknown>;
    };

    expect(props.id).toBe("neighborhoods:mvt:windowed");
    expect(props.pickable).toBe(false);
    expect(props.extensions).toEqual([filter]);
    expect(props.filterRange).toEqual([[2000, 2020]]);
    expect(props.getFilterValue).toBe(getFilterValue);
    expect(props.extruded).toBe(true);
    expect(props.updateTriggers.getFilterValue).toBe("range:year");
    expect(props.updateTriggers.getElevation).toEqual([
      {
        attribute: "height",
        domain: [0, 100],
        range: [0, 1_000],
      },
    ]);
    expect(props.renderSubLayers).toBeTypeOf("function");
  });

  // The page that draws the images asks for this: the graphics card's own
  // filter cannot be trusted there.
  it.each([["without labels", undefined], ["with labels", '"Inter"']])("draws of a tile only what lies in the ranges it was given, %s", (_name, labelFont) => {
    const well = (name: string, year: number | null) => ({ type: "Feature", properties: { name, year }, geometry: { type: "Point", coordinates: [0.5, 0.5] } });
    const data = [well("old", 1998), well("first", 2000), well("last", 2010), well("new", 2011), well("undated", null)];
    const drawn = (dims?: LiveDim[]) => {
      const layer = createTiledLayer(
        {
          ...tiled,
          style: { ...defaultStyle("POINT"), label: { attribute: "name", size: 12, color: { r: 0, g: 0, b: 0, a: 1 }, haloWidth: 0, haloColor: { r: 0, g: 0, b: 0, a: 0 } } },
          tiles: { ...tiled.tiles, dims },
        },
        { interactive: false, markScale: 1, labelTone: "light", labelFont },
      ) as unknown as { props: { renderSubLayers: (props: Record<string, unknown>) => unknown } };
      return [layer.props.renderSubLayers({ id: "tile", data })].flat()
        .map((part) => (part as { props: { data: typeof data } }).props.data.map((f) => f.properties.name));
    };
    const parts = labelFont ? 2 : 1;
    expect(drawn([{ field: "year", kind: "range", range: [2000, 2010] }])).toEqual(Array(parts).fill(["first", "last"]));
    expect(drawn()).toEqual(Array(parts).fill(["old", "first", "last", "new", "undated"]));
  });

  it("tells its host that every tile in view has drawn or that one has failed, and the canvas of every change of them", () => {
    const told: string[] = [], answer = {};
    const result = createTiledLayer(
      { ...tiled, tiles: { ...tiled.tiles!, onDrawn: () => told.push("host"), onShown: () => told.push("whole"), onFailed: () => told.push("failed"), answer } },
      { interactive: true, markScale: 1, labelTone: "light", onTiles: (id) => told.push(id) },
    ) as MVTLayer;
    result.props.onViewportLoad?.([]);
    expect(told).toEqual(["host"]);
    (result.props as unknown as { onTiles: () => void }).onTiles();
    expect(told).toEqual(["host", "neighborhoods"]);
    (result.props as unknown as { onWhole: () => void }).onWhole();
    expect(told).toEqual(["host", "neighborhoods", "whole"]);
    (result.props as unknown as { onFailed: () => void }).onFailed();
    expect(told).toEqual(["host", "neighborhoods", "whole", "failed"]);
    // The answer that named the tiles: with a new one the failed are asked for again.
    expect((result.props as unknown as { answer: unknown }).answer).toBe(answer);
  });

  it("rejects construction without a usable tiled source", () => {
    expect(() =>
      createTiledLayer(
        { ...tiled, tiles: null },
        { interactive: true, markScale: 1, labelTone: "light" },
      ),
    ).toThrow("requires a tile URL");
  });
});

/**
 * A low canvas takes the map under zoom 0, down to -2: a phone on its side
 * with the whole world on it, an embed under 512 pixels high. Archives begin
 * at zoom 0, and a tile layer shows nothing under its lowest zoom unless it
 * is told the ground it covers. Both rules are the installed library's own
 * and are asked here: which tiles it chooses, and whether it hands on what
 * they drew.
 */
describe("tiles under the archive's lowest zoom", () => {
  type Asked = { width?: number; height?: number; zoom: number; longitude?: number; latitude?: number; repeat?: boolean };
  const view = ({ width = 844, height = 390, zoom, longitude = 0, latitude = 0, repeat = true }: Asked) =>
    new WebMercatorViewport({ width, height, longitude, latitude, zoom, repeat });
  const layerFrom = (minZoom: number) => createTiledLayer(
    { id: "quakes", style: defaultStyle("POINT"), tiles: { url: "/api/tiles/quakes/{z}/{x}/{y}", minZoom, maxZoom: 14 } },
    { interactive: true, markScale: 1, labelTone: "light" },
  ) as MVTLayer;
  /** The tiles the layer's own tileset chooses for a view. */
  const chosen = (viewport: WebMercatorViewport, minZoom = 0) => {
    const { props } = layerFrom(minZoom);
    const tileset = new props.TilesetClass({ getTileData: () => null, extent: props.extent, minZoom: props.minZoom, maxZoom: props.maxZoom });
    return tileset.getTileIndices({ viewport, minZoom, maxZoom: 14, zRange: null }).map(({ x, y, z }) => `${z + 0}/${x}/${y}`).sort();
  };
  /** What the layer hands on to be drawn, its one tile loaded and drawn. */
  const handedOn = (viewport: WebMercatorViewport, minZoom = 0) => {
    const layer = layerFrom(minZoom);
    const drawn = [{ props: { highlightedObjectIndex: -1, highlightColor: undefined } }];
    const tile = { isLoaded: true, content: [{}], layers: drawn };
    Object.assign(layer, { context: { viewport }, state: { data: layer.props.data, tileset: { tiles: [tile] } } });
    return { given: [layer.renderLayers()].flat(2), drawn };
  };

  it.each([-0.02, -0.39, -0.5, -0.72, -1.3, -2])("chooses the world's one tile and draws it at %d", (zoom) => {
    expect(chosen(view({ zoom }))).toEqual(["0/0/0"]);
    const { given, drawn } = handedOn(view({ zoom }));
    expect(given).toEqual(drawn);
  });

  it("chooses the lowest tiles there are where an archive begins later", () => {
    expect(chosen(view({ zoom: -0.39 }), 1)).toEqual(["1/0/0", "1/0/1", "1/1/0", "1/1/1"]);
    expect(handedOn(view({ zoom: 0.3 }), 1).given).toHaveLength(1);
  });

  it("chooses as before from the lowest zoom up, the poles and the seam of the world with it", () => {
    const { width, height } = { width: 1280, height: 800 };
    for (const at of [{ zoom: 1.35 }, { zoom: 2, latitude: 80 }, { zoom: 3, latitude: -80 }, { zoom: 4.6, longitude: 179.9, latitude: 40 }, { zoom: 9, longitude: 13.4, latitude: 52.5 }]) {
      const viewport = view({ width, height, ...at });
      const plain = new (layerFrom(0).props.TilesetClass)({ getTileData: () => null, minZoom: 0, maxZoom: 14 }).getTileIndices({ viewport, minZoom: 0, maxZoom: 14, zRange: null });
      expect(chosen(viewport), JSON.stringify(at)).toEqual(plain.map(({ x, y, z }) => `${z}/${x}/${y}`).sort());
    }
  });
});

/**
 * A tile's labels take the same paint a feature layer's do: an automatic part
 * follows the tone of the basemap under the tiles, an own part keeps its
 * colour, and the tiled layer's opacity reaches them as it is, once.
 */
describe("a tile's labels over the basemap's tone", () => {
  const source = {
    id: "districts",
    style: {
      ...defaultStyle("POLYGON"),
      opacity: 0.5,
      label: {
        attribute: "name", size: 12, textPaint: "automatic" as const, color: { r: 36, g: 50, b: 48, a: 1 },
        haloPaint: "own" as const, haloWidth: 2, haloColor: { r: 200, g: 40, b: 40, a: 0.5 },
      },
    },
    tiles: { url: "/api/tiles/districts/{z}/{x}/{y}.pbf" },
  };
  type Built = { props: { opacity: number; renderSubLayers: (props: Record<string, unknown>) => unknown; updateTriggers: Record<string, unknown> } };
  const labelsOf = (tone: "light" | "dark") => {
    const layer = createTiledLayer(source, { interactive: false, markScale: 1, labelFont: '"Inter"', labelTone: tone }) as unknown as Built;
    const drawn = layer.props.renderSubLayers({
      id: "tile-0", opacity: layer.props.opacity,
      data: [{ type: "Feature", properties: { name: "Gatsibo" }, geometry: { type: "Point", coordinates: [30, -2] } }],
    }) as [unknown, { props: { getColor: number[]; outlineColor: number[]; outlineWidth: number; opacity: number } }];
    return { layer, text: drawn[1].props };
  };

  it("paints the automatic text for the tone and keeps the halo of the label's own", () => {
    // The label's own 2 px halo at 12 px, in the text layer's outline unit:
    // 64 atlas pixels per 12 px of text, three quarters of an atlas pixel
    // per unit, written out rather than read from the code under test.
    const outlineWidth = (2 * 64) / (0.75 * 12);
    expect(labelsOf("dark").text).toMatchObject({ getColor: [0xe9, 0xec, 0xf3, 255], outlineWidth, outlineColor: [200, 40, 40, 128] });
    expect(labelsOf("light").text).toMatchObject({ getColor: [0x24, 0x32, 0x30, 255], outlineWidth, outlineColor: [200, 40, 40, 128] });
  });

  it("draws them at the tiled layer's opacity, as it is", () => {
    const { layer, text } = labelsOf("dark");
    expect(text.opacity).toBe(layer.props.opacity);
  });

  it("repaints the tiles already drawn when the tone under them changes", () => {
    expect(labelsOf("light").layer.props.updateTriggers.renderSubLayers)
      .not.toEqual(labelsOf("dark").layer.props.updateTriggers.renderSubLayers);
  });
});
