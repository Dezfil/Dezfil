import { getViewportForBounds } from "@xyflow/react";
import { describe, expect, it } from "vitest";
import { arrangeByDependency, NODE_H, NODE_W } from "./arrange";
import { BIKES, DISTRICTS, POPULATION, RACKS_ARRANGED, graphOf, madeUp, movedByHand, numbers } from "./canvas-fixtures";
import { bandReserve } from "./CanvasFurniture";
import { NAME_TEXT, nameRooms, spills, type Place } from "./name-room";
import { BADGE, NAME_GAP, SQUARE, TILE_W } from "./tile-geometry";
import { BARE_ZOOM, FAR_ZOOM, MIN_ZOOM, TEXT_MIN, fitOptions, leastText } from "./view";

const edges = (tiles: Place[]) => ({ left: Math.min(...tiles.map((t) => t.x)), right: Math.max(...tiles.map((t) => t.x)) + TILE_W });
const roomsOf = (zoom: number, ...tiles: Place[]) => nameRooms(tiles, edges(tiles), zoom);
const tile = (id: string, x: number, y: number): Place => ({ id, x, y });

describe("the room for a tile's words", () => {
  it("ends one name before the next one on the same height begins, at any zoom", () => {
    for (const zoom of [2, 1, 0.68, 0.4]) {
      const rooms = roomsOf(zoom, tile("a", 0, 0), tile("b", 240, 0), tile("c", 480, 0));
      const [a, b] = [rooms.get("a")!.width, rooms.get("b")!.width];
      expect((240 - a / 2 - b / 2) * zoom).toBeGreaterThanOrEqual(8 - 1e-9);
    }
  });

  it("goes past the tile where nothing stands beside it, a little way outside the graph", () => {
    const rooms = roomsOf(1, tile("a", 0, 0), tile("b", 240, 400), tile("c", 480, 800));
    expect(rooms.get("a")!.width).toBe(TILE_W + 2 * 40);
    expect(rooms.get("b")!.width).toBeGreaterThan(2 * TILE_W);
  });

  it("ends before a tile that stands in the name's way, lower or higher than its own", () => {
    const words = SQUARE.y + SQUARE.h + NAME_GAP;
    const rooms = roomsOf(1, tile("a", 240, 0), tile("way", 384, words), tile("far", 1200, 900));
    const nameEnd = 240 + TILE_W / 2 + rooms.get("a")!.width / 2;
    expect(nameEnd).toBeLessThanOrEqual(384 + SQUARE.x - 8);
    expect(nameEnd).toBeGreaterThan(384);
  });

  it("is none where not even a letter fits", () => {
    expect(roomsOf(0.3, tile("a", 0, 0), tile("b", 100, 0)).get("a")!.width).toBe(0);
    expect(roomsOf(0.4, tile("a", 0, 0), tile("b", 100, 0)).get("a")!.width).toBeGreaterThan(0);
  });

  it("counts the lines that fit above the next tile below, the name always", () => {
    const pitch = NODE_H + 28;
    const lines = (zoom: number, below = pitch) => roomsOf(zoom, tile("a", 0, 0), tile("b", 0, below)).get("a")!.lines;
    expect(lines(1)).toBeGreaterThanOrEqual(3);
    expect(lines(1, 96)).toBe(1);
    expect(lines(1, 40)).toBe(1);
    expect(roomsOf(1, tile("a", 0, 0)).get("a")!.lines).toBe(Infinity);
  });

  it("ends two lines above the next tile of an arranged column at the far zoom, and one at the bare zoom, and no further down", () => {
    const next = NODE_H + 28 - BADGE.out;
    const foot = (lines: number, zoom: number) => SQUARE.h + NAME_GAP + lines * 1.5 * leastText(zoom) + (lines - 1);
    expect(foot(2, FAR_ZOOM)).toBeLessThanOrEqual(next);
    expect(foot(2, FAR_ZOOM - 0.1)).toBeGreaterThan(next);
    expect(foot(1, BARE_ZOOM)).toBeLessThanOrEqual(next);
    expect(foot(1, BARE_ZOOM - 0.05)).toBeGreaterThan(next);
    expect(roomsOf(FAR_ZOOM, tile("a", 0, 0), tile("b", 0, NODE_H + 28)).get("a")!.lines).toBeGreaterThanOrEqual(2);
  });

  it("knows a name that is too long for its room", () => {
    expect(spills("berlin_districts", NAME_TEXT, 1, 144)).toBe(false);
    expect(spills("berlin_districts_with_population", NAME_TEXT, 1, 144)).toBe(true);
    // The same name takes more of the canvas as it shrinks.
    expect(spills("berlin_districts", NAME_TEXT, 0.5, 144)).toBe(true);
  });
});

describe("the names of a canvas arranged by hand", () => {
  const next = numbers(7);
  const canvases = Array.from({ length: 12 }, () => {
    const { members, edges: links } = graphOf(madeUp(next, 5, 25));
    return Object.entries(movedByHand(next, arrangeByDependency(members, links))).map(([id, p]) => tile(id, p.x, p.y));
  });

  it.each([1.15, 0.8, FAR_ZOOM, 0.45, BARE_ZOOM, MIN_ZOOM])("lie on no other name and on no tile beside them at zoom %s", (zoom) => {
    let drawn = 0;
    for (const tiles of canvases) {
      const rooms = nameRooms(tiles, edges(tiles), zoom);
      const names = tiles.flatMap((t) => {
        const { width } = rooms.get(t.id)!;
        const [middle, top] = [t.x + TILE_W / 2, t.y + SQUARE.h + NAME_GAP];
        return width > 0 ? [{ t, left: middle - width / 2, right: middle + width / 2, top, bottom: top + 1.5 * Math.max(NAME_TEXT, leastText(zoom)) }] : [];
      });
      drawn += names.length;
      const lies = (a: (typeof names)[number], b: { left: number; right: number; top: number; bottom: number }) =>
        a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
      for (const a of names) {
        for (const b of names) if (a !== b) expect(lies(a, b), `${a.t.id} on ${b.t.id}`).toBe(false);
        for (const t of tiles) {
          if (Math.abs(t.x - a.t.x) < 1.5 * SQUARE.w) continue;
          expect(lies(a, { left: t.x + SQUARE.x, right: t.x + SQUARE.x + SQUARE.w, top: t.y, bottom: t.y + SQUARE.h }), `${a.t.id} on the tile of ${t.id}`).toBe(false);
        }
      }
    }
    expect(drawn).toBeGreaterThan(0);
  });
});

/** Three tables and two steps on a 1280 by 720 screen with the results open:
 * the everyday view of a small workflow. */
describe("a small workflow as it opens on a laptop with the results open", () => {
  const names = {
    [DISTRICTS]: "berlin_districts",
    [BIKES]: "cyclist_collisions_2025",
    [POPULATION]: "district_population",
    joined: "wf_district_collisions",
    keyed: "wf_district_rates",
  };
  const tiles = Object.entries(RACKS_ARRANGED).map(([id, p]) => tile(id, p.x, p.y));
  const [xs, ys] = [tiles.map((t) => t.x), tiles.map((t) => t.y)];
  const bounds = { x: Math.min(...xs), y: Math.min(...ys), width: Math.max(...xs) + NODE_W - Math.min(...xs), height: Math.max(...ys) + NODE_H - Math.min(...ys) };
  const screen = { width: 1280, height: 720 };
  const fit = fitOptions("full", false, bandReserve("full", 300));
  const view = getViewportForBounds(bounds, screen.width, screen.height, fit.minZoom!, fit.maxZoom!, fit.padding!);
  const rooms = nameRooms(tiles, edges(tiles), view.zoom);
  /** A name's own width on the screen, at the size it is drawn. */
  const onScreen = (name: string) => name.length * 0.6 * Math.max(NAME_TEXT * view.zoom, TEXT_MIN);

  it("opens at about two thirds", () => {
    expect(view.zoom).toBeGreaterThan(FAR_ZOOM);
    expect(view.zoom).toBeLessThan(0.75);
  });

  it.each(Object.entries(names))("shows %s whole", (id, name) => {
    expect(onScreen(name)).toBeLessThanOrEqual(rooms.get(id)!.width * view.zoom);
    expect(rooms.get(id)!.lines).toBeGreaterThanOrEqual(2);
  });

  it("starts no name under the column of buttons, which ends at 476", () => {
    for (const t of tiles) {
      const middle = view.x + (t.x + TILE_W / 2) * view.zoom;
      expect(middle - Math.min(onScreen(names[t.id as keyof typeof names]), rooms.get(t.id)!.width * view.zoom) / 2).toBeGreaterThanOrEqual(476);
    }
  });
});
