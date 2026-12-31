// On a column of plain days the timeline moves by whole days. A window of one
// day shows that day's points at every moment it plays, in the builder and on
// the published page, and what it leaves behind is a day too.
//
// Environment: the documented gate (isolated server, fresh data dir).
// Run with DEZFIL_BASE_URL at the server.
import { expect, test, type Page } from "@playwright/test";
import { addLayer, createMap, patchLayer, patchMap, publishMap, readLayer, routeHouse, saveSettled, seedCsv } from "./support";
import { targetColorCount } from "./png-probes";

const table = `days_${Date.now().toString(36)}`;
/** Four points on each day, each day in its color. */
const COLORS: Record<number, [number, number, number]> = { 1: [220, 30, 30], 2: [30, 60, 220], 3: [20, 160, 60], 4: [230, 150, 0], 5: [150, 30, 200], 6: [0, 170, 190] };
const csv = ["day,number,lon,lat", ...Object.keys(COLORS).flatMap((day) => [0, 1, 2, 3].map((n) =>
  `2025-05-0${day},${day},${13.3 + Number(day) * 0.03},${52.47 + n * 0.03}`))].join("\n");

const readout = (page: Page) => page.getByTestId("timeline-window").innerText();
/** The days whose points are on the map: far more of a color than the legend's
 * swatch has. */
async function days(page: Page): Promise<number[]> {
  const shot = await page.screenshot(), there: number[] = [];
  for (const [day, color] of Object.entries(COLORS)) if (await targetColorCount(page, shot, color) > 1000) there.push(Number(day));
  return there;
}
/** What the map shows at the moments one can be sure of: the strip said the
 * same before the picture and after it. */
async function watch(page: Page, ms: number): Promise<string[]> {
  const seen: string[] = [];
  for (const until = Date.now() + ms; Date.now() < until;) {
    const before = await readout(page), there = await days(page);
    if (await readout(page) === before) seen.push(`${before}: ${there.join(" ")}`);
  }
  return [...new Set(seen)];
}

test("a window of one day plays from day to day, with the points of each", async ({ page, context }) => {
  await routeHouse(context, { basemapStyleStub: true });
  await page.goto("/maps");
  await seedCsv(page, table, csv);
  const map = await createMap(page, `${table} map`);
  const layer = await addLayer(page, map, "Counts", `SELECT day::DATE AS day, 'no ' || number AS number, ST_Point(lon, lat) AS geometry FROM "${table}"`);
  const { style } = await readLayer<{ style: object }>(page, layer);
  const filter = (min: string | null, max: string | null) => ({ kind: "timerange", field: "day", min, max });
  await patchLayer(page, layer, { filters: [filter("2025-05-02", "2025-05-02")], style: { ...style, fillOpacity: 1, pointRadius: 14, strokeWidth: 0, fill: {
    type: "categorical", attribute: "number", palette: "custom", other: { r: 120, g: 120, b: 120, a: 1 },
    map: Object.entries(COLORS).map(([value, [r, g, b]]) => ({ value: `no ${value}`, color: { r, g, b, a: 1 } })) } } });
  // All days within the middle of the page, which is where a color is read.
  await patchMap(page, map, { viewport: { lng: 13.44, lat: 52.53, zoom: 10.3 }, timeline: { layerId: layer, field: "day", speed: 4 } });
  const token = await publishMap(page, map);

  await page.goto(`/maps/${map}`);
  await expect.poll(() => days(page)).toEqual([2]);
  expect(await readout(page)).toBe("2 May 2025");
  await page.getByRole("button", { name: "Play", exact: true }).click();
  const seen = await watch(page, 6_000);
  expect(seen.length).toBeGreaterThan(2);
  expect(seen.filter((moment) => !/^(\d) May 2025: \1$/.test(moment)), "a moment with other points than its day's").toEqual([]);
  await page.getByRole("button", { name: "Pause", exact: true }).click();
  await saveSettled(page);
  const left = (await readout(page)).replace(/^(\d).*$/, "2025-05-0$1");
  const { filters } = await readLayer<{ filters: { min: string | null; max: string | null }[] }>(page, layer);
  // An end at the edge of the days there are is open.
  expect(filters).toEqual([filter(left === "2025-05-01" ? null : left, left === "2025-05-06" ? null : left)]);

  await page.goto(`/v/${token}`);
  await expect(page.locator(".maplibregl-canvas")).toBeVisible();
  await expect.poll(async () => (await days(page)).length).toBe(1);
  await page.getByRole("button", { name: "Play", exact: true }).click();
  const read = await watch(page, 4_000);
  expect(read.filter((moment) => !/^(\d) May 2025: \1$/.test(moment))).toEqual([]);
});
