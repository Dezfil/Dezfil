import { afterEach, describe, expect, it, vi } from "vitest";
import { bboxAreaKm2, type Bbox } from "@/lib/bbox";
import { assertOsmAreaWithinBudget } from "@/lib/osm/import";
import { OVERTURE_THEMES, themeAreaLimit, type OvertureTheme } from "@/lib/overture/catalogue";
import { assertAreaWithinBudget } from "@/lib/overture/import";
import { areaLine, OWN_AREA, ZOOM_FIRST, type AreaWay } from "./area-line";

/** A box of about that many square kilometres around the equator. */
function boxOf(km2: number): Bbox {
  const half = Math.sqrt(km2 / (111.32 * 110.57)) / 2;
  return [10 - half, -half, 10 + half, half];
}
/** The box whose area is exactly the limit, and the next ones in and out. */
function around(limit: number): { below: Bbox; at: Bbox; above: Bbox } {
  const at = boxOf(limit);
  // Rounding leaves the drawn box a hair off: it is moved until it is not over.
  while (bboxAreaKm2(at) > limit) at[2] -= 1e-13;
  return { at, below: [at[0], at[1], at[2] - 1e-6, at[3]], above: [at[0], at[1], at[2] + 1e-6, at[3]] };
}

afterEach(() => vi.unstubAllEnvs());

/** What the server says to the same box: yes, or no. */
const accepts = (assert: () => void) => { try { assert(); return true; } catch { return false; } };

describe("the line and the server agree on what is too much", () => {
  const sources = [
    ...Object.keys(OVERTURE_THEMES).map((theme) => ({
      name: `Overture ${theme}`, variable: "DEZFIL_OVERTURE_MAX_KM2",
      limit: (max: number) => themeAreaLimit(theme as OvertureTheme, max),
      server: (box: Bbox) => assertAreaWithinBudget(theme as OvertureTheme, box),
    })),
    { name: "OpenStreetMap", variable: "DEZFIL_OSM_MAX_KM2", limit: (max: number) => max, server: assertOsmAreaWithinBudget },
  ];
  // The setting as it comes, and as an administrator may have changed it.
  it.each(sources.flatMap((source) => [100, 10_000, 25_000].map((max) => ({ ...source, max }))))("$name with the setting at $max km²", ({ variable, limit, server, max }) => {
    vi.stubEnv(variable, String(max));
    const limitKm2 = limit(max);
    const boxes = around(limitKm2);
    const fits = (box: Bbox) => areaLine({ way: "rect", box, limitKm2 }).fits;
    expect({ below: fits(boxes.below), at: fits(boxes.at), above: fits(boxes.above) }).toEqual({ below: true, at: true, above: false });
    for (const box of Object.values(boxes)) expect(accepts(() => server(box))).toBe(fits(box));
  });
});

describe("the line", () => {
  const box = boxOf(2400);
  const big = boxOf(31_000);
  it.each<[string, Parameters<typeof areaLine>[0], Partial<ReturnType<typeof areaLine>>]>([
    ["says how much of how much", { way: "rect", box, limitKm2: 25_000 }, { value: "2,400 of up to 25,000 km²", problem: null, fits: true }],
    ["keeps a tenth for a small area", { way: "rect", box: boxOf(4.04), limitKm2: 25_000 }, { value: "4.0 of up to 25,000 km²", fits: true }],
    ["is the area alone where there is no limit", { way: "boundary", box, limitKm2: null }, { value: "2,400 km²", problem: null, fits: true }],
    ["asks to come closer first", { way: "rect", box: null, limitKm2: 25_000, zoomFirst: true }, { value: ZOOM_FIRST, said: ZOOM_FIRST, problem: null, fits: false }],
    ["has nothing to say before a shape is drawn", { way: "draw", box: null, limitKm2: 25_000 }, { value: "—", said: "", problem: null, fits: false }],
    ["leaves a query with its own area alone, whatever the map shows", { way: "rect", box: big, limitKm2: 25_000, ownArea: true }, { value: OWN_AREA, said: OWN_AREA, problem: null, fits: true }],
  ])("%s", (_, chosen, expected) => expect(areaLine(chosen)).toMatchObject(expected));

  it.each<[AreaWay, string]>([
    ["rect", "Too big to import. Zoom in: up to 25,000 km² at once."],
    ["view", "Too big to import. Zoom in: up to 25,000 km² at once."],
    ["draw", "Too big to import. Draw a smaller area: up to 25,000 km² at once."],
    ["layer", "Too big to import. Choose a smaller area: up to 25,000 km² at once."],
    ["boundary", "Too big to import. Choose a smaller area: up to 25,000 km² at once."],
  ])("says what helps when too much is chosen by %s", (way, problem) => {
    expect(areaLine({ way, box: big, limitKm2: 25_000 })).toEqual({ value: "31,000 km²", problem, said: "", fits: false });
  });
});
